/**
 * The checks that find incidents (docs/operations/02-incidents.md). Each one reads a bounded number of
 * rows through an index, never calls a model or a provider, and tells normal waiting apart from failure:
 * a registration with the carriers or a run waiting for approval is not broken.
 *
 * A check has two halves. `scan` lists the records worth looking at; `evaluate` looks at one record and
 * says whether the condition is there. The same `evaluate` is what closes an incident: an incident
 * closes only when every record it names is evaluated again and none still shows the condition.
 */
import { reconcilable } from "./reconcile";
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { maskAddress } from "../cleaners/portal";
import { earlyCentsOf, isEarlyAutumnPlan, PLANS } from "../billing/catalog";
import type { Area, Check, Kind, OpenState, Severity } from "./catalog";
import { setupHealth } from "./setupHealth";
import { UNMETERED_WARNING, unmeteredWithoutReason } from "./readiness";
import { ERASURE_REPORT_AFTER } from "../knowledge/schema";
import { accountState, WATCHED_ACCOUNTS } from "../ai/account";
import { PROVIDER_NAMES } from "../ai/registry";
import { environment } from "../environment";
import { isInternalCompany } from "../../intelligence/internal";
import { blocksOnePerson, parseFingerprint, WATCHED_KINDS } from "../failures";
import { monthOf } from "../economics/governorStore";
import { MISMATCH_ALERT_AT, MISMATCH_REASONS, SETTINGS_REASONS, VERIFIED_FORMS, type VerificationReason } from "../formVerification/words";
import { dayOf } from "../tutorials/content";
import { bpsText, centsText, microsToCents } from "../economics/margin";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Related = { table: string; id: string };

export type Finding = {
  /** The incident this belongs to. Several records can share one key (for example one per company). */
  key: string;
  kind: Kind;
  area: Area;
  companyId?: Id<"companies">;
  provider?: string;
  severity: Severity;
  state: OpenState;
  title: string;
  impact: string;
  nextAction: string;
  diagnostics?: string;
  /** The record that shows it. */
  source: Related;
  /** When the condition began on this record, as well as the record can tell. */
  since: number;
  /** Automatic recovery attempts the record shows. */
  attempts: number;
  /** How many times it happened, when one record stands for several (reports of one failure). Absent: once. */
  count?: number;
  /** For a key several records share: the title and impact for n of them. */
  plural?: (n: number) => { title: string; impact: string };
};

export type Detector = {
  check: Check;
  /** How often it runs. Shown as stale when it has not finished for three of these. */
  everyMinutes: number;
  /**
   * "reports": all it can see is recent reports, so their absence shows only that nobody reported again. Its incidents
   * close as "no further reports" and nobody is told the problem is fixed. Absent: it reads the records themselves, so
   * a condition that is gone is gone.
   */
  evidence?: "reports";
  scan: (ctx: QueryCtx, now: number) => Promise<Related[]>;
  evaluate: (ctx: QueryCtx, source: Related, now: number) => Promise<Finding | null>;
};

const ref = (table: string, id: string): Related => ({ table, id });
const many = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;
const ago = (ms: number) => (ms >= DAY ? many(Math.floor(ms / DAY), "day", "days") : ms >= HOUR ? many(Math.floor(ms / HOUR), "hour", "hours") : many(Math.max(1, Math.floor(ms / MINUTE)), "minute", "minutes"));

async function load<T extends TableNames>(ctx: QueryCtx, table: T, source: Related): Promise<Doc<T> | null> {
  if (source.table !== table) return null;
  const id = ctx.db.normalizeId(table, source.id);
  return id ? await ctx.db.get(id) : null;
}

const AGENT_NAMES: Record<string, string> = { dispatch: "Dispatch", recruiter: "Recruiter", sales: "Sales", retention: "Care & Retention", quality: "Quality" };
const agentName = (agent: string) => AGENT_NAMES[agent] ?? agent;

// ── Agent work ────────────────────────────────────────────────────────────────────────────────────

/** The activation sweep (every 5 minutes) retries a step 30 seconds after its lease runs out. Twenty minutes means it is not running. */
const LEASE_STUCK = 20 * MINUTE;
/** The same sweep starts whatever is due. A task still queued half an hour after its turn, with nothing ahead of it, was never picked up. */
const START_STUCK = 30 * MINUTE;
const FAILED_WINDOW = 7 * DAY;

/** A company still in its first setup, with nothing it could open yet. */
async function nothingUsableYet(ctx: QueryCtx, companyId: Id<"companies">): Promise<boolean> {
  const setup = await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
  return setup !== null && setup.optedIn !== true && setup.milestones.firstUsableAt === undefined;
}

/** Its batch is live and nothing in it is running or due before it. A paused, closed or canceled company's work waits rightly. */
async function neverPickedUp(ctx: QueryCtx, task: Doc<"activationTasks">, now: number): Promise<boolean> {
  const activation = await ctx.db.get(task.activationId);
  const company = await ctx.db.get(task.companyId);
  if (!activation || activation.status === "canceled" || !company || company.suspendedAt !== undefined || company.closingAt !== undefined) return false;
  const batch = await ctx.db.query("activationTasks").withIndex("by_activation", (q) => q.eq("activationId", activation._id)).take(40);
  if (batch.some((row) => row.state === "working" && (row.leaseUntil ?? 0) >= now)) return false;
  return !batch.some((row) => task.dependsOn.includes(row.template) && (row.state === "queued" || row.state === "working"));
}

const agentWork: Detector = {
  check: "agent_work",
  everyMinutes: 5,
  async scan(ctx, now) {
    const stuck = await ctx.db
      .query("activationTasks")
      .withIndex("by_state_lease", (q) => q.eq("state", "working").lt("leaseUntil", now - LEASE_STUCK))
      .take(100);
    const failed = await ctx.db
      .query("activationTasks")
      .withIndex("by_state_updated", (q) => q.eq("state", "failed").gt("updatedAt", now - FAILED_WINDOW))
      .order("desc")
      .take(100);
    const waiting = await ctx.db
      .query("activationTasks")
      .withIndex("by_state_updated", (q) => q.eq("state", "queued").lt("updatedAt", now - START_STUCK))
      .take(100);
    return [...stuck, ...failed, ...waiting].map((task) => ref("activationTasks", task._id));
  },
  async evaluate(ctx, source, now) {
    const task = await load(ctx, "activationTasks", source);
    if (!task) return null;
    if (task.state === "working" && task.leaseUntil !== undefined && task.leaseUntil < now - LEASE_STUCK) {
      return {
        key: `agent_task_lease_expired:${task.companyId}`,
        kind: "agent_task_lease_expired",
        area: "agents",
        companyId: task.companyId,
        severity: "high",
        state: "needs_staff",
        title: `${agentName(task.agent)} first work stopped reporting`,
        impact: `“${task.title}” has not moved for ${ago(now - task.leaseUntil)}. Nothing it made has been lost.`,
        nextAction: "The activation recovery job should have retried this step 30 seconds after its lease ran out. Check that the job is running.",
        diagnostics: `task ${task._id}, attempt ${task.attempts}, lease ended ${new Date(task.leaseUntil).toISOString()}`,
        source,
        since: task.leaseUntil,
        attempts: task.attempts,
        plural: (n) => ({ title: `${many(n, "agent step", "agent steps")} stopped reporting`, impact: `${many(n, "piece", "pieces")} of first agent work have not moved. Nothing they made has been lost.` }),
      };
    }
    if (task.state === "queued" && task.nextRunAt < now - START_STUCK && (await neverPickedUp(ctx, task, now))) {
      return {
        key: `agent_task_not_started:${task.companyId}`,
        kind: "agent_task_not_started",
        area: "agents",
        companyId: task.companyId,
        severity: "high",
        state: "needs_staff",
        title: `${agentName(task.agent)} first work never started`,
        impact: `“${task.title}” was due ${ago(now - task.nextRunAt)} ago and has not begun. Nothing was lost, and nothing is waiting on the Owner.`,
        nextAction: "The activation sweep (every 5 minutes) should have started it. Check that the job is running and read its last error.",
        diagnostics: `task ${task._id}, attempt ${task.attempts}, due ${new Date(task.nextRunAt).toISOString()}`,
        source,
        since: task.nextRunAt,
        attempts: task.attempts,
        plural: (n) => ({ title: `${many(n, "piece", "pieces")} of first work never started`, impact: "They were due and have not begun. Nothing was lost, and nothing is waiting on the Owner." }),
      };
    }
    if (task.state === "failed") {
      return {
        key: `agent_task_failed:${task.companyId}`,
        kind: "agent_task_failed",
        area: "agents",
        companyId: task.companyId,
        // Alerted at the default level only when it is all the company was waiting for: nothing setup made can be opened yet.
        severity: (await nothingUsableYet(ctx, task.companyId)) ? "high" : "medium",
        state: "needs_staff",
        title: `${agentName(task.agent)} could not finish “${task.title}”`,
        impact: "This first piece of agent work stopped after its retries. The owner sees it as not finished.",
        nextAction: "Read the last error, fix the cause, and have the owner start it again. Close this once it is handled.",
        diagnostics: task.lastError ? `last error: ${task.lastError.slice(0, 300)}` : undefined,
        source,
        since: task.updatedAt,
        attempts: task.attempts,
        plural: (n) => ({ title: `${many(n, "piece", "pieces")} of agent work failed after retries`, impact: "First agent work stopped after its retries. The owner sees it as not finished." }),
      };
    }
    return null;
  },
};

/** The chat sweep (every 2 minutes) closes a response whose heartbeat is 3 minutes old. Fifteen minutes means it is not running. */
const CHAT_STUCK = 15 * MINUTE;

const chatRuns: Detector = {
  check: "chat_runs",
  everyMinutes: 5,
  async scan(ctx, now) {
    const out: Related[] = [];
    for (const status of ["running", "queued"] as const) {
      const rows = await ctx.db
        .query("chatRuns")
        .withIndex("by_status_heartbeat", (q) => q.eq("status", status).lt("heartbeatAt", now - CHAT_STUCK))
        .take(50);
      out.push(...rows.map((run) => ref("chatRuns", run._id)));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    const run = await load(ctx, "chatRuns", source);
    if (!run || (run.status !== "running" && run.status !== "queued") || run.heartbeatAt >= now - CHAT_STUCK) return null;
    return {
      key: "chat_run_not_closed",
      kind: "chat_run_not_closed",
      area: "platform",
      severity: "medium",
      state: "needs_staff",
      title: "A chat response was never closed",
      impact: "A person sees a Company Chat answer still working. Actions it already carried out are not repeated.",
      nextAction: "The job that closes interrupted chat responses (every 2 minutes) is not keeping up. Check the scheduled jobs.",
      diagnostics: `run ${run._id}, last heartbeat ${new Date(run.heartbeatAt).toISOString()}`,
      source,
      since: run.heartbeatAt,
      attempts: 0,
      plural: (n) => ({ title: `${many(n, "chat response was", "chat responses were")} never closed`, impact: "People see Company Chat answers still working. Actions already carried out are not repeated." }),
    };
  },
};

// ── Communications ────────────────────────────────────────────────────────────────────────────────

/** A delivery report usually arrives within minutes. After an hour without one, a person checks the provider. */
const RECEIPT_WAIT = HOUR;

const uncertainMessages: Detector = {
  check: "uncertain_messages",
  everyMinutes: 10,
  async scan(ctx) {
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_status_attempted", (q) => q.eq("status", "unconfirmed"))
      .order("desc")
      .take(200);
    // One being checked with the provider (lib/operations/reconcile.ts) is still unsettled until the check answers.
    const checking = [];
    for (const status of ["queued", "sending"] as const) {
      const queued = await ctx.db
        .query("messages")
        .withIndex("by_status_attempted", (q) => q.eq("status", status))
        .order("desc")
        .take(200);
      checking.push(...queued.filter((row) => row.reconcile !== undefined));
    }
    // A message a person chose to leave is no longer tracked.
    return [...rows, ...checking].filter((row) => row.purpose !== "member_notice" && row.reviewedAt === undefined).map((row) => ref("messages", row._id));
  },
  async evaluate(ctx, source, now) {
    const message = await load(ctx, "messages", source);
    const unsettled = message && (message.status === "unconfirmed" || (message.reconcile !== undefined && (message.status === "queued" || message.status === "sending")));
    if (!message || !unsettled || message.purpose === "member_notice" || message.reviewedAt !== undefined) return null;
    const since = message.attemptedAt ?? message.queuedAt;
    // Waiting for the delivery report, or being checked with the provider under its own key (lib/operations/reconcile.ts).
    const checkable = reconcilable(message, now);
    const waiting = now - since < RECEIPT_WAIT || message.reconcile !== undefined;
    const route = message.sentVia ?? message.provider;
    return {
      key: `message_unconfirmed:${message.companyId}`,
      kind: "message_unconfirmed",
      area: "communications",
      companyId: message.companyId,
      provider: route,
      severity: "medium",
      state: waiting ? "recovering" : "needs_staff",
      title: "A message's delivery is not confirmed",
      impact: "It is not known whether one message reached its recipient. It is not being sent again.",
      nextAction: waiting
        ? "Waiting for the provider's delivery report, or for the check under the message's own key; either settles it."
        : checkable
          ? "No delivery report arrived. The company (or support) can check with Telnyx under the message's key: a replay means it went, nothing is sent twice."
          : "No delivery report arrived and the provider's replay window has passed. Look the message up at the provider before anyone sends it again.",
      diagnostics: `message ${message._id} (${message.purpose}, ${message.channel ?? "sms"} via ${route ?? "unknown"}${message.providerMessageId ? `, provider id ${message.providerMessageId}` : ", no provider id"})`,
      source,
      since,
      attempts: message.attempts,
      plural: (n) => ({ title: `${many(n, "message's delivery is", "messages' delivery is")} not confirmed`, impact: `It is not known whether ${many(n, "message", "messages")} reached their recipients. None is being sent again.` }),
    };
  },
};

const NOTICE_WINDOW = DAY;
const NOTICE_FAILURES = 3;

const ownerNotices: Detector = {
  check: "owner_notices",
  everyMinutes: 15,
  async scan(ctx, now) {
    const failed = await ctx.db
      .query("messages")
      .withIndex("by_status_attempted", (q) => q.eq("status", "failed").gt("attemptedAt", now - NOTICE_WINDOW))
      .take(300);
    const members = new Set<string>();
    for (const row of failed) if (row.purpose === "member_notice" && row.memberId) members.add(row.memberId);
    return [...members].map((id) => ref("members", id));
  },
  async evaluate(ctx, source, now) {
    const member = await load(ctx, "members", source);
    if (!member || member.status !== "active") return null;
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_company_member", (q) => q.eq("companyId", member.companyId).eq("memberId", member._id).gt("queuedAt", now - NOTICE_WINDOW))
      .order("desc")
      .take(50);
    const notices = recent.filter((row) => row.purpose === "member_notice");
    const failures = notices.filter((row) => row.status === "failed");
    if (failures.length < NOTICE_FAILURES) return null;
    // A notice that went through after the last failure means the address works again.
    const lastFailure = Math.max(...failures.map((row) => row.queuedAt));
    if (notices.some((row) => (row.status === "sent" || row.status === "delivered") && row.queuedAt > lastFailure)) return null;
    const address = member.email ? maskAddress("email", member.email) : "their address";
    return {
      key: `owner_notice_failing:${member._id}`,
      kind: "owner_notice_failing",
      area: "communications",
      companyId: member.companyId,
      provider: "resend",
      severity: member.role === "owner" ? "high" : "medium",
      state: "needs_staff",
      title: `Notifications to the company's ${member.role} are failing`,
      impact: `${many(failures.length, "notification", "notifications")} to ${address} failed in the last day. They may not know about decisions waiting for them.`,
      nextAction: "Check the sending provider's record for this address (bounce, suppression, mailbox full) and ask the company for a working address.",
      diagnostics: failures[0].problem ? `last problem: ${failures[0].problem.slice(0, 200)}` : undefined,
      source,
      since: Math.min(...failures.map((row) => row.queuedAt)),
      attempts: failures.length,
    };
  },
};

/** The stuck-send job (every 5 minutes) marks a send unconfirmed 5 minutes after it started. Twenty minutes means it is not running. */
const SENDING_STUCK = 20 * MINUTE;

/**
 * A queued message goes within seconds, and a retry within minutes, each on its own timer. One still queued
 * after this long has lost its timer (a restore does not bring timers back) and will never go by itself.
 */
export const QUEUED_STUCK = 2 * HOUR;

const QUEUED_READ = 2000;

/**
 * Messages queued longer than QUEUED_STUCK, oldest first. Queued rows that were never attempted sort first in the index.
 * One planned for a later time (Recruiter's sending hours, a follow-up someone scheduled) is stuck only once that time
 * is as long past: until then it waits as it should, and calling it lost would have someone send it a second time.
 */
export async function stuckQueued(ctx: QueryCtx, now: number, limit = 20): Promise<Doc<"messages">[]> {
  const out: Doc<"messages">[] = [];
  let read = 0;
  for await (const row of ctx.db.query("messages").withIndex("by_status_attempted", (q) => q.eq("status", "queued"))) {
    if (Math.max(row.queuedAt, row.attemptedAt ?? 0, row.scheduledFor ?? 0) < now - QUEUED_STUCK) out.push(row);
    read += 1;
    if (out.length >= limit || read >= QUEUED_READ) break;
  }
  return out;
}

const stuckSends: Detector = {
  check: "stuck_sends",
  everyMinutes: 5,
  async scan() {
    return [ref("platform", "stuck_sends"), ref("platform", "stuck_queued")];
  },
  async evaluate(ctx, source, now) {
    if (source.table === "platform" && source.id === "stuck_queued") {
      const waiting = await stuckQueued(ctx, now);
      if (waiting.length === 0) return null;
      const oldest = Math.min(...waiting.map((row) => row.queuedAt));
      return {
        key: "message_stuck_queued",
        kind: "message_stuck_queued",
        area: "platform",
        severity: "high",
        state: "needs_staff",
        title: "Messages are queued and not going",
        impact: `${many(waiting.length, "message has", "messages have")}${waiting.length === 20 ? " (or more)" : ""} been queued for over two hours. Their send timers are gone, as happens after a restore, so they will not go by themselves. Nothing is sent again automatically.`,
        nextAction: "List them with `npx convex run restoration:status`. For each, check with the provider that it did not already go, then have the company send it again or stop it. Do not requeue in bulk.",
        diagnostics: `oldest queued ${new Date(oldest).toISOString()}`,
        source,
        since: oldest,
        attempts: 0,
      };
    }
    if (source.table !== "platform" || source.id !== "stuck_sends") return null;
    const stuck = await ctx.db
      .query("messages")
      .withIndex("by_status_attempted", (q) => q.eq("status", "sending").lt("attemptedAt", now - SENDING_STUCK))
      .take(20);
    if (stuck.length === 0) return null;
    const oldest = stuck[0].attemptedAt ?? now;
    return {
      key: "send_recovery_stopped",
      kind: "send_recovery_stopped",
      area: "platform",
      severity: "high",
      state: "needs_staff",
      title: "Stuck-send recovery has stopped",
      impact: `${many(stuck.length, "message has", "messages have")}${stuck.length === 20 ? " (or more)" : ""} been “sending” for over 20 minutes. They are not being sent again, but nobody has been told.`,
      nextAction: "Check that the “find sends that never finished” job is running and not failing.",
      diagnostics: `oldest started ${new Date(oldest).toISOString()}`,
      source,
      since: oldest,
      attempts: 0,
    };
  },
};

const SIGNAL_WINDOW = 30 * MINUTE;
const SIGNAL_FAILURES = 3;
const SIGNAL_ESCALATE = 10;

function providerOfPath(path: string): string | undefined {
  const match = /^\/webhooks\/([a-z-]+)/.exec(path);
  if (!match) return undefined;
  return match[1] === "stripe-billing" ? "stripe" : match[1];
}

const inboundProcessing: Detector = {
  check: "inbound_processing",
  everyMinutes: 5,
  async scan(ctx, now) {
    const rows = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "webhook_failed").gt("at", now - SIGNAL_WINDOW))
      .take(500);
    return [...new Set(rows.map((row) => row.source))].map((path) => ref("webhook", path));
  },
  async evaluate(ctx, source, now) {
    if (source.table !== "webhook") return null;
    const rows = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "webhook_failed").gt("at", now - SIGNAL_WINDOW))
      .take(500);
    const mine = rows.filter((row) => row.source === source.id);
    if (mine.length < SIGNAL_FAILURES) return null;
    return {
      key: `inbound_processing_failed:${source.id}`,
      kind: "inbound_processing_failed",
      area: "communications",
      provider: providerOfPath(source.id),
      severity: "high",
      state: mine.length >= SIGNAL_ESCALATE ? "needs_staff" : "investigating",
      title: `Callbacks to ${source.id} are failing`,
      impact: `${many(mine.length, "callback", "callbacks")} could not be processed in the last 30 minutes: replies, delivery reports or status changes from this provider may be late. The provider sends each one again.`,
      nextAction: mine.length >= SIGNAL_ESCALATE ? "Read the backend logs for this route and fix the cause. Callbacks the provider retries are processed once it works." : "Watching: the provider retries failed callbacks.",
      diagnostics: `last error: ${mine[mine.length - 1].detail}`,
      source,
      since: mine[0].at,
      attempts: mine.length,
    };
  },
};

// ── Texting registration ──────────────────────────────────────────────────────────────────────────

const TEXTING_STALL = 2 * HOUR;
/** The registration reconcile reads a quiet registration back from Telnyx every six hours. Twelve without a check means it is not. */
const CARRIER_UNCHECKED = 12 * HOUR;
const NUMBER_CONNECT_WAIT = HOUR;

const texting: Detector = {
  check: "texting",
  everyMinutes: 15,
  async scan(ctx) {
    const out: Related[] = [];
    for (const status of ["needs_you", "interrupted", "failed", "provisioning", "approved", "waiting_on_carriers"] as const) {
      const rows = await ctx.db
        .query("textingRequests")
        .withIndex("by_status_requested", (q) => q.eq("status", status))
        .take(200);
      out.push(...rows.map((row) => ref("textingRequests", row._id)));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    const request = await load(ctx, "textingRequests", source);
    if (!request) return null;
    const base = { area: "communications" as const, companyId: request.companyId, provider: "telnyx", source, attempts: request.resubmissions ?? 0 };
    const diagnostics = request.diagnostics ? `brand ${request.diagnostics.brand ?? "-"}, campaign ${request.diagnostics.campaign ?? "-"}, assignment ${request.diagnostics.assignment ?? "-"}, order ${request.diagnostics.order ?? "-"}` : undefined;
    const updated = request.updatedAt ?? request.requestedAt;
    if (request.status === "needs_you") {
      const needs = request.needs;
      const what = needs?.kind === "code" ? "the one-time code the carriers sent to the owner's mobile" : needs?.kind === "number" ? "a new number choice" : `corrected details${needs?.fields.length ? ` (${needs.fields.join(", ")})` : ""}`;
      return { ...base, key: `texting_needs_owner:${request._id}`, kind: "texting_needs_owner", severity: "medium", state: "waiting_owner", title: "Texting registration needs the owner", impact: `Business texting is on hold until the owner provides ${what}. Their earlier answers are kept.`, nextAction: "The owner completes the step in Texting setup.", diagnostics, since: needs?.at ?? updated };
    }
    if (request.status === "interrupted") {
      return { ...base, key: `texting_interrupted:${request._id}`, kind: "texting_interrupted", severity: "high", state: "waiting_provider", title: "Carriers interrupted this company's texting", impact: "Texts from this company are stopped until the registration is restored. Nothing is queued to go out all at once afterwards.", nextAction: "Read the carrier's reason in the diagnostics and help the owner correct the registration.", diagnostics, since: updated };
    }
    if (request.status === "failed") {
      return { ...base, key: `texting_failed:${request._id}`, kind: "texting_failed", severity: "high", state: "needs_staff", title: "Texting setup failed", impact: "This company cannot text customers or cleaners.", nextAction: "Read the problem, fix the cause at Telnyx or with the owner, and start provisioning again. Close this once handled.", diagnostics: [request.problem, diagnostics].filter(Boolean).join(" · ") || undefined, since: updated };
    }
    if ((request.status === "provisioning" || request.status === "approved") && (request.leaseUntil ?? 0) < now && updated < now - TEXTING_STALL) {
      return { ...base, key: `texting_stalled:${request._id}`, kind: "texting_stalled", severity: "medium", state: "needs_staff", title: "Texting setup is not progressing", impact: `Setup has been at “${request.step ?? request.status}” for ${ago(now - updated)} with nothing running.`, nextAction: "Check the provisioning step's last attempt (look at Telnyx before trying again: a create call may have gone through).", diagnostics, since: updated };
    }
    if (request.status === "waiting_on_carriers") {
      if (request.campaignApprovedAt && !request.assignedAt && request.campaignApprovedAt < now - NUMBER_CONNECT_WAIT) {
        return { ...base, key: `texting_number_not_connected:${request._id}`, kind: "texting_number_not_connected", severity: "high", state: "needs_staff", title: "Campaign approved, number not connected", impact: "The carriers approved the campaign, but the company's number is not attached to it yet, so texting cannot start.", nextAction: "Check the number's campaign assignment at Telnyx.", diagnostics, since: request.campaignApprovedAt };
      }
      const checked = request.lastCheckedAt ?? request.requestedAt;
      if (checked < now - CARRIER_UNCHECKED) {
        return { ...base, key: `texting_stalled:${request._id}`, kind: "texting_stalled", severity: "medium", state: "needs_staff", title: "Registration status is not being checked", impact: `The carriers' decision has not been read back for ${ago(now - checked)}. Approval may already have come.`, nextAction: "Check that the “texting registrations reconcile” job is running.", diagnostics, since: checked };
      }
      // Waiting for the carriers' review, and being checked: normal.
      return null;
    }
    return null;
  },
};

// ── Connections ───────────────────────────────────────────────────────────────────────────────────

const MAILBOX_FAILURES = 3;
const MAILBOX_ESCALATE = 6;

function inboxWork(purposes: readonly string[] | undefined): string {
  const list = purposes && purposes.length > 0 ? purposes : ["hiring"];
  const parts: string[] = [];
  if (list.includes("hiring")) parts.push("Recruiter cannot check new applications");
  if (list.includes("care")) parts.push("Care & Retention cannot read customer replies");
  if (list.includes("sales")) parts.push("Sales cannot read new inquiries");
  if (list.includes("operations")) parts.push("operations mail is not being read");
  return parts.join("; ");
}

const mailboxes: Detector = {
  check: "mailboxes",
  everyMinutes: 10,
  async scan(ctx) {
    const out: Related[] = [];
    for (const status of ["expired", "error"] as const) {
      const rows = await ctx.db
        .query("mailboxConnections")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(200);
      out.push(...rows.map((row) => ref("mailboxConnections", row._id)));
    }
    const connected = await ctx.db
      .query("mailboxConnections")
      .withIndex("by_status", (q) => q.eq("status", "connected"))
      .take(1000);
    out.push(...connected.filter((row) => row.failures >= MAILBOX_FAILURES).map((row) => ref("mailboxConnections", row._id)));
    return out;
  },
  async evaluate(ctx, source) {
    const box = await load(ctx, "mailboxConnections", source);
    if (!box || box.provider === "mock") return null;
    const base = { area: "connections" as const, companyId: box.companyId, provider: box.provider, source, attempts: box.failures, diagnostics: `${maskAddress("email", box.address)}${box.problem ? ` · ${box.problem.slice(0, 200)}` : ""}` };
    const work = inboxWork(box.purposes);
    if (box.status === "expired") {
      return { ...base, key: `mailbox_reconnect:${box._id}`, kind: "mailbox_reconnect", severity: "high", state: "waiting_owner", title: `The ${box.provider === "gmail" ? "Gmail" : "Outlook"} inbox needs reconnecting`, impact: `${work}. Everything already read is saved.`, nextAction: "The owner reconnects the inbox. Reading picks up where it stopped.", since: box.lastSyncAt ?? box.createdAt };
    }
    if (box.status === "error" || box.failures >= MAILBOX_FAILURES) {
      const escalate = box.status === "error" || box.failures >= MAILBOX_ESCALATE;
      return { ...base, key: `mailbox_read_failing:${box._id}`, kind: "mailbox_read_failing", severity: "medium", state: escalate ? "needs_staff" : "recovering", title: "Inbox reads are failing", impact: `${work} while reads fail. Everything already read is saved.`, nextAction: escalate ? "Reads keep failing. Read the problem and check the provider." : "The inbox is read again every 10 minutes.", since: box.lastSyncAt ?? box.createdAt };
    }
    return null;
  },
};

const GOOGLE_FEATURE_WORK: Record<string, string> = {
  drive: "Documents are not being saved to or read from Google Drive",
  calendar: "Visits are not being synced with Google Calendar",
  business_profile: "Google reviews are not being read or answered",
  ads: "Google Ads drafts and reports are paused",
  conversions: "Booked jobs are not being reported to Google Ads",
};
const GOOGLE_UNCERTAIN = HOUR;

const google: Detector = {
  check: "google",
  everyMinutes: 10,
  async scan(ctx, now) {
    const out: Related[] = [];
    const expired = await ctx.db
      .query("googleConnections")
      .withIndex("by_status", (q) => q.eq("status", "expired"))
      .take(200);
    out.push(...expired.map((row) => ref("googleConnections", row._id)));
    for (const status of ["failed", "uncertain"] as const) {
      const rows = await ctx.db
        .query("googleJobs")
        .withIndex("by_status_next", (q) => q.eq("status", status))
        .order("desc")
        .take(200);
      out.push(...rows.filter((row) => status === "uncertain" || row.updatedAt > now - FAILED_WINDOW).map((row) => ref("googleJobs", row._id)));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    const connection = await load(ctx, "googleConnections", source);
    if (connection) {
      if (connection.status !== "expired") return null;
      const work = GOOGLE_FEATURE_WORK[connection.feature ?? "drive"] ?? "Google work is paused";
      return { key: `google_reconnect:${connection._id}`, kind: "google_reconnect", area: "connections", companyId: connection.companyId, provider: "google", severity: "medium", state: "waiting_owner", title: "Google needs reconnecting", impact: `${work}. Nothing already saved is lost.`, nextAction: "The owner reconnects Google for this tool.", diagnostics: `${connection.feature ?? "legacy"} · ${maskAddress("email", connection.email)}${connection.problem ? ` · ${connection.problem.slice(0, 200)}` : ""}`, source, since: connection.lastRefreshAt ?? connection.connectedAt, attempts: 0 };
    }
    const job = await load(ctx, "googleJobs", source);
    if (!job) return null;
    if (job.status === "uncertain") {
      const waiting = job.updatedAt > now - GOOGLE_UNCERTAIN;
      return { key: `google_job_uncertain:${job.companyId}`, kind: "google_job_uncertain", area: "connections", companyId: job.companyId, provider: "google", severity: "medium", state: waiting ? "recovering" : "needs_staff", title: "A Google write's outcome is unknown", impact: "Google may or may not have made one change. It is checked by its key before anything is tried again.", nextAction: waiting ? "Waiting for the reconcile by key." : "The reconcile has not settled it in an hour. Look the change up in Google.", diagnostics: `${job.kind} job ${job._id}${job.lastError ? ` · ${job.lastError.slice(0, 200)}` : ""}`, source, since: job.updatedAt, attempts: job.attempts, plural: (n) => ({ title: `${many(n, "Google write's", "Google writes'")} outcome unknown`, impact: `Google may or may not have made ${many(n, "change", "changes")}. Each is checked by its key before anything is tried again.` }) };
    }
    if (job.status === "failed" && job.updatedAt > now - FAILED_WINDOW) {
      const linked = job.connectionId ? await ctx.db.get(job.connectionId) : null;
      const expired = linked?.status === "expired";
      return { key: `google_job_failed:${job.companyId}:${job.kind}`, kind: "google_job_failed", area: "connections", companyId: job.companyId, provider: "google", severity: "low", state: expired ? "waiting_owner" : "needs_staff", title: `Google ${job.kind.replace(/_/g, " ")} failed`, impact: "One piece of Google work stopped after its retries.", nextAction: expired ? "Waits for the owner to reconnect Google." : "Read the error and fix the cause. Close this once handled.", diagnostics: `job ${job._id}${job.lastError ? ` · ${job.lastError.slice(0, 200)}` : ""}`, source, since: job.updatedAt, attempts: job.attempts, plural: (n) => ({ title: `Google ${job.kind.replace(/_/g, " ")} failed ${many(n, "time", "times")}`, impact: `${many(n, "piece", "pieces")} of Google work stopped after their retries.` }) };
    }
    return null;
  },
};

const connectors: Detector = {
  check: "connectors",
  everyMinutes: 15,
  async scan(ctx) {
    const rows = await ctx.db
      .query("connectorConnections")
      .withIndex("by_status", (q) => q.eq("status", "expired"))
      .take(200);
    return rows.map((row) => ref("connectorConnections", row._id));
  },
  async evaluate(ctx, source) {
    const connection = await load(ctx, "connectorConnections", source);
    if (!connection || connection.status !== "expired") return null;
    const system = connection.system === "jobber" ? "Jobber" : "Housecall Pro";
    return { key: `connector_reconnect:${connection._id}`, kind: "connector_reconnect", area: "connections", companyId: connection.companyId, provider: connection.system, severity: "low", state: "waiting_owner", title: `${system} needs reconnecting`, impact: `Clients cannot be imported from ${system}. Clients already imported are kept.`, nextAction: `The owner reconnects ${system}.`, diagnostics: connection.problem?.slice(0, 200), source, since: connection.lastReadAt ?? connection.connectedAt, attempts: 0 };
  },
};

/** QuickBooks Online: Intuit ended the authorization (convex/quickbooks.ts), so only the Owner reconnecting helps. */
/** What the Owner does about each Quo problem only they can fix. The rest clear by themselves or have their own notice. */
const QUO_STOPPED: Partial<Record<string, { title: string; nextAction: string }>> = {
  key_rejected: { title: "Quo no longer accepts the company's key", nextAction: "The owner pastes a new Quo key." },
  no_credits: { title: "The company's Quo account is out of credits", nextAction: "The owner adds credits in Quo." },
  subscription_expired: { title: "The company's Quo subscription ended", nextAction: "The owner renews it in Quo." },
};

/**
 * The company's own HighLevel, Quo or Square account stopped accepting Selestial. The provider breaker doesn't cover
 * these on purpose (one company's account says nothing about anyone else's), so this is where staff see it: that
 * company's agents can't text, or its customers can't pay, until the Owner acts.
 */
const companyAccounts: Detector = {
  check: "company_accounts",
  everyMinutes: 10,
  async scan(ctx) {
    const highlevel = await ctx.db.query("highlevelConnections").withIndex("by_status", (q) => q.eq("status", "reconnect_required")).take(200);
    const square = await ctx.db.query("squareConnections").withIndex("by_status_expires", (q) => q.eq("status", "needs_reconnect")).take(200);
    const quo: Doc<"quoConnections">[] = [];
    // A refused key reads "disconnected", as one the Owner disconnected does, so both are read and told apart below.
    for (const status of ["disconnected", "degraded"] as const) quo.push(...(await ctx.db.query("quoConnections").withIndex("by_status", (q) => q.eq("status", status)).order("desc").take(1000)));
    return [
      ...highlevel.map((row) => ref("highlevelConnections", row._id)),
      ...quo.filter((row) => row.disconnectedAt === undefined && row.problem && QUO_STOPPED[row.problem.kind]).map((row) => ref("quoConnections", row._id)),
      ...square.map((row) => ref("squareConnections", row._id)),
    ];
  },
  async evaluate(ctx, source) {
    const base = { kind: "company_account_stopped" as const, area: "connections" as const, severity: "medium" as const, state: "waiting_owner" as const, source, attempts: 0 };
    if (source.table === "highlevelConnections") {
      const row = await load(ctx, "highlevelConnections", source);
      if (!row || row.status !== "reconnect_required") return null;
      return { ...base, key: `company_account:${row._id}`, companyId: row.companyId, provider: "highlevel", title: "HighLevel needs reconnecting", impact: "Agents can't read or send messages through this company's HighLevel account. What was already read is saved.", nextAction: "The owner reconnects HighLevel.", diagnostics: row.problem?.slice(0, 200), since: row.lastSuccessAt ?? row.connectedAt };
    }
    if (source.table === "quoConnections") {
      const row = await load(ctx, "quoConnections", source);
      const stopped = row?.problem && row.disconnectedAt === undefined ? QUO_STOPPED[row.problem.kind] : undefined;
      if (!row?.problem || !stopped) return null;
      return { ...base, key: `company_account:${row._id}`, companyId: row.companyId, provider: "quo", title: stopped.title, impact: "Agents can't text from this company's Quo numbers. Conversations already here are saved.", nextAction: stopped.nextAction, diagnostics: row.problem.words.slice(0, 200), since: row.problem.at };
    }
    const row = await load(ctx, "squareConnections", source);
    if (!row || row.status !== "needs_reconnect") return null;
    return { ...base, key: `company_account:${row._id}`, companyId: row.companyId, provider: "square", severity: "high", title: "Square needs reconnecting", impact: "Customers can't pay this company by card through Square. Payments already recorded are safe.", nextAction: "The owner reconnects Square.", diagnostics: row.problem?.slice(0, 200), since: row.updatedAt };
  },
};

const quickbooks: Detector = {
  check: "quickbooks",
  everyMinutes: 15,
  async scan(ctx) {
    const rows = await ctx.db
      .query("quickbooksConnections")
      .withIndex("by_status", (q) => q.eq("status", "needs_reconnect"))
      .take(200);
    return rows.map((row) => ref("quickbooksConnections", row._id));
  },
  async evaluate(ctx, source) {
    const connection = await load(ctx, "quickbooksConnections", source);
    if (!connection || connection.status !== "needs_reconnect") return null;
    return { key: `quickbooks_reconnect:${connection._id}`, kind: "quickbooks_reconnect", area: "connections", companyId: connection.companyId, provider: "quickbooks", severity: "low", state: "waiting_owner", title: "QuickBooks needs reconnecting", impact: "Selestial can't reach QuickBooks until the Owner reconnects it. Nothing in QuickBooks was changed.", nextAction: "The owner reconnects QuickBooks.", diagnostics: connection.problem?.slice(0, 200), source, since: connection.lastRefreshAt ?? connection.connectedAt, attempts: 0 };
  },
};

// ── Billing ───────────────────────────────────────────────────────────────────────────────────────

/** The settlement sweeps run every 5 minutes. A settlement due an hour ago means they are not. */
const SETTLE_OVERDUE = HOUR;
/** Finished work that was not charged, and a failed plan payment no company was found for, are shown this long. */
const BILLING_REVIEW_WINDOW = 3 * DAY;
/** How convex/billingLock.ts keeps a failed plan payment it could not match to a company. */
const UNMATCHED_PLAN_FAILURE = "stripe.invoice.payment_failed.unmatched";

/** The month-12 move should be on Autumn's record this long before the price changes. */
const EARLY_SWITCH_DUE = 7 * DAY;

/**
 * An early-user company whose move to the full price is failing, not yet on Autumn's record a week before
 * month 12 ends, or past month 12 and still on the early-user price. Never silent: the company would otherwise keep paying
 * a price the offer does not give.
 */
async function earlyOfferSwitch(ctx: QueryCtx, source: Related, now: number): Promise<Finding | null> {
  const row = await load(ctx, "earlyOffers", source);
  if (!row || row.state !== "claimed" || row.offerEndsAt === undefined) return null;
  const account = await ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", row.companyId).eq("env", row.env))
    .unique();
  // Ending anyway (cancelled), or no longer on an early-user plan: nothing to move.
  if (!account || !isEarlyAutumnPlan(account.autumnPlanId) || account.subscription.endsAt !== null) return null;
  const late = now > row.offerEndsAt + DAY;
  const due = now > row.offerEndsAt - EARLY_SWITCH_DUE && !row.switchConfirmedAt;
  if (!row.switchProblem && !due && !late) return null;
  const endsOn = new Date(row.offerEndsAt).toISOString().slice(0, 10);
  // Companies are on two early-user prices: the one this company bought at is the one named.
  const early = `$${earlyCentsOf(account.autumnPlanId) / 100}`;
  const full = `$${PLANS.operate.monthlyCents / 100}`;
  return {
    key: `early_offer_switch:${row.companyId}`,
    kind: "early_offer_switch",
    area: "billing",
    companyId: row.companyId,
    provider: "autumn",
    severity: late ? "critical" : "high",
    state: row.switchProblem || late ? "needs_staff" : "recovering",
    title: late ? `Early-user company is still on ${early} after month 12` : `Early-user price is not yet set to move to ${full}`,
    impact: late ? `The 12 months at ${early} ended on ${endsOn}, and Autumn still bills ${early}. The Owner was told the price would be ${full} from that date.` : `The 12 months at ${early} end on ${endsOn}. The move to ${full} at the end of that billing period is not on Autumn's record yet.`,
    nextAction: row.switchProblem ? "Read the problem, then check the customer in Autumn: the plan should show Operate scheduled for the end of the 12th period. The hourly sweep asks again." : "Check that the “early-user offer” job is running, and the customer in Autumn.",
    diagnostics: [row.switchProblem, `attempts ${row.switchAttempts ?? 0}`, row.switchRequestedAt ? `asked ${new Date(row.switchRequestedAt).toISOString()}` : "not asked yet"].filter(Boolean).join(" · "),
    source,
    since: row.switchRequestedAt ?? row.offerEndsAt - EARLY_SWITCH_DUE,
    attempts: row.switchAttempts ?? 0,
  };
}

/** A run that called a model with no charge open. Prospector before release is hidden and staff-only, and is still counted. */
function unmeteredRun(run: Doc<"agentRuns">): boolean {
  return run.chargeOpenedAt !== undefined && run.executionId === undefined && run.turns > 0;
}

/** Stripe's statuses for a dispute still open (convex/billingDisputes.ts). */
const DISPUTE_OPEN = ["warning_needs_response", "needs_response", "warning_under_review", "under_review"] as const;

/** An open chargeback on a payment to Selestial: answered in Stripe before the bank's deadline, or lost by default. */
async function openDispute(ctx: QueryCtx, source: Related, now: number): Promise<Finding | null> {
  const row = await load(ctx, "billingDisputes", source);
  if (!row || !(DISPUTE_OPEN as readonly string[]).includes(row.status)) return null;
  const needsAnswer = row.status === "needs_response" || row.status === "warning_needs_response";
  const due = row.evidenceDueBy !== undefined ? new Date(row.evidenceDueBy).toISOString().slice(0, 10) : null;
  const dollars = `$${(row.amountCents / 100).toFixed(2)}`;
  return {
    key: `billing_dispute:${row.disputeId}`,
    kind: "billing_dispute",
    area: "billing",
    ...(row.companyId ? { companyId: row.companyId } : {}),
    provider: "stripe",
    severity: needsAnswer ? (row.evidenceDueBy !== undefined && row.evidenceDueBy - now < 3 * DAY ? "critical" : "high") : "medium",
    state: needsAnswer ? "needs_staff" : "recovering",
    title: needsAnswer ? "A payment to Selestial is disputed and needs an answer" : "A disputed payment is with the bank",
    impact: `${dollars} (${row.reason.replace(/_/g, " ")}) is held by Stripe.${row.companyId ? "" : " No company was matched to this payment."}${needsAnswer && due ? ` Evidence is due by ${due}; with none, the dispute is lost.` : ""}`,
    nextAction: needsAnswer ? "Open the dispute in Stripe, gather the invoice, plan terms and usage from Staff › Finance, and submit evidence." : "Nothing to do until the bank decides. Stripe sends the outcome.",
    diagnostics: [`dispute ${row.disputeId}`, row.invoiceId ? `invoice ${row.invoiceId}` : null, `status ${row.status}`].filter(Boolean).join(" · "),
    source,
    since: row.openedAt,
    attempts: 0,
  };
}

const aiBilling: Detector = {
  check: "ai_billing",
  everyMinutes: 10,
  async scan(ctx, now) {
    const out: Related[] = [];
    const unverified = await ctx.db
      .query("aiExecutions")
      .withIndex("by_settlement_next", (q) => q.eq("settlement", "unverified"))
      .take(200);
    out.push(...unverified.map((row) => ref("aiExecutions", row._id)));
    for (const settlement of ["pending_confirm", "pending_release"] as const) {
      const overdue = await ctx.db
        .query("aiExecutions")
        .withIndex("by_settlement_next", (q) => q.eq("settlement", settlement).lt("nextSettleAt", now - SETTLE_OVERDUE))
        .take(50);
      out.push(...overdue.map((row) => ref("aiExecutions", row._id)));
    }
    const unbilled = await ctx.db
      .query("aiExecutions")
      .withIndex("by_settlement_next", (q) => q.eq("settlement", "unbilled"))
      .order("desc")
      .take(100);
    out.push(...unbilled.filter((row) => row.updatedAt > now - BILLING_REVIEW_WINDOW).map((row) => ref("aiExecutions", row._id)));
    // Production agent runs that reached a model with no charge open (convex/intelligence/charging.ts): the router
    // refuses these before every model call, so any found means a path around it.
    if (environment() === "production") {
      for (const status of ["running", "done", "failed", "stopped"] as const) {
        const runs = await ctx.db
          .query("agentRuns")
          .withIndex("by_status_heartbeat", (q) => q.eq("status", status).gt("heartbeatAt", now - BILLING_REVIEW_WINDOW))
          .take(200);
        out.push(...runs.filter(unmeteredRun).map((row) => ref("agentRuns", row._id)));
      }
    }
    const strangers = await ctx.db
      .query("billingWebhooks")
      .withIndex("by_type_received", (q) => q.eq("type", UNMATCHED_PLAN_FAILURE).gt("receivedAt", now - BILLING_REVIEW_WINDOW))
      .take(50);
    out.push(...strangers.map((row) => ref("billingWebhooks", row._id)));
    // Open chargebacks on payments to Selestial (convex/billingDisputes.ts).
    for (const env of ["sandbox", "production"] as const) {
      for (const status of DISPUTE_OPEN) {
        const open = await ctx.db
          .query("billingDisputes")
          .withIndex("by_env_status", (q) => q.eq("env", env).eq("status", status))
          .take(100);
        out.push(...open.map((row) => ref("billingDisputes", row._id)));
      }
    }
    // Early-user companies whose move to $299 is failing or late (convex/earlyOffer.ts).
    for (const env of ["sandbox", "production"] as const) {
      const claimed = await ctx.db
        .query("earlyOffers")
        .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", "claimed"))
        .take(200);
      out.push(...claimed.filter((row) => row.switchProblem || (row.offerEndsAt !== undefined && now > row.offerEndsAt - EARLY_SWITCH_DUE)).map((row) => ref("earlyOffers", row._id)));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    if (source.table === "earlyOffers") return earlyOfferSwitch(ctx, source, now);
    if (source.table === "billingDisputes") return openDispute(ctx, source, now);
    if (source.table === "agentRuns") {
      const run = await load(ctx, "agentRuns", source);
      if (!run || environment() !== "production" || !unmeteredRun(run) || (run.heartbeatAt ?? 0) <= now - BILLING_REVIEW_WINDOW) return null;
      // An internal test company's uncharged work is meant (intelligence/internal.ts): reported apart, never an alert.
      if (await isInternalCompany(ctx, run.companyId)) return null;
      return {
        key: `agent_run_unmetered:${run.companyId}`,
        kind: "agent_run_unmetered",
        area: "billing",
        companyId: run.companyId,
        severity: "high",
        state: "needs_staff",
        title: "Agent work ran without a charge",
        impact: "A production agent run called a model with no credit charge open. The company was not charged; Selestial paid the model cost.",
        nextAction: "Find how the run got past the router's billing check (intelligence/router.ts mayRun) and close that path. Check that the rate card in force prices agent_run.",
        diagnostics: `run ${run._id} (${run.agent}, ${run.turns} model turns, ${run.costMicros} µ$, ${run.status})`,
        source,
        since: run.startedAt ?? run.createdAt,
        attempts: 0,
        plural: (n) => ({ title: `${many(n, "agent run", "agent runs")} ran without a charge`, impact: "Production agent runs called a model with no credit charge open. The company was not charged; Selestial paid the model cost." }),
      };
    }
    if (source.table === "billingWebhooks") {
      const event = await load(ctx, "billingWebhooks", source);
      if (!event || event.type !== UNMATCHED_PLAN_FAILURE || event.receivedAt <= now - BILLING_REVIEW_WINDOW) return null;
      return { key: "plan_invoice_unmatched", kind: "plan_invoice_unmatched", area: "billing", provider: "stripe", severity: "high", state: "needs_staff", title: "A failed plan payment matched no company", impact: "Stripe reported a failed Selestial plan payment and no company could be found for it. Nobody was warned and no account was locked.", nextAction: "Find the customer in Stripe, check which company it is, and contact the Owner. Check that Autumn puts its customer id on the Stripe customer.", diagnostics: `Stripe event ${event.deliveryId}${event.customerId ? ` · customer ${event.customerId}` : ""}`, source, since: event.receivedAt, attempts: 0, plural: (n) => ({ title: `${many(n, "failed plan payment", "failed plan payments")} matched no company`, impact: "Stripe reported failed Selestial plan payments and no company could be found for them. Nobody was warned and no account was locked." }) };
    }
    const row = await load(ctx, "aiExecutions", source);
    if (!row) return null;
    if (row.settlement === "unbilled" && row.updatedAt > now - BILLING_REVIEW_WINDOW) {
      return { key: `ai_work_unbilled:${row.companyId}`, kind: "ai_work_unbilled", area: "billing", companyId: row.companyId, provider: "autumn", severity: "low", state: "needs_staff", title: "Finished AI work was not charged", impact: "The work finished and was delivered; Autumn refused its charge, usually because the credit hold had expired. The company was not charged and the work will not run again.", nextAction: "Check why the charge was refused. If holds are expiring before work finishes, the hold time for this kind of work is too short.", diagnostics: `execution ${row._id} (${row.task}, ${row.charged ?? row.credits} credits)${row.settleProblem ? ` · ${row.settleProblem.slice(0, 200)}` : ""}`, source, since: row.updatedAt, attempts: row.settleAttempts, plural: (n) => ({ title: `${many(n, "piece", "pieces")} of finished AI work ${n === 1 ? "was" : "were"} not charged`, impact: "The work finished and was delivered; Autumn refused the charges, usually because the credit holds had expired. The company was not charged and nothing will run again." }) };
    }
    if (row.settlement === "unverified") {
      return { key: `ai_settlement_unverified:${row.companyId}`, kind: "ai_settlement_unverified", area: "billing", companyId: row.companyId, provider: "autumn", severity: "medium", state: "needs_staff", title: "An AI credit charge is unsettled", impact: "The work finished; only its charge could not be confirmed with Autumn after every retry. The work will not run again.", nextAction: "Compare with Autumn's usage record, then confirm or release the hold.", diagnostics: `execution ${row._id} (${row.task}, ${row.credits} credits)${row.settleProblem ? ` · ${row.settleProblem.slice(0, 200)}` : ""}`, source, since: row.updatedAt, attempts: row.settleAttempts, plural: (n) => ({ title: `${many(n, "AI credit charge is", "AI credit charges are")} unsettled`, impact: "The work finished; only the charges could not be confirmed with Autumn after every retry. Nothing will run again." }) };
    }
    if ((row.settlement === "pending_confirm" || row.settlement === "pending_release") && row.nextSettleAt !== undefined && row.nextSettleAt < now - SETTLE_OVERDUE) {
      return { key: "ai_settlement_overdue", kind: "ai_settlement_overdue", area: "platform", provider: "autumn", severity: "high", state: "needs_staff", title: "AI credit settlements are overdue", impact: "Credit holds are waiting to be confirmed or released. Owners' available credits may look lower than they are.", nextAction: "Check that the “billing settles and recovers AI work” job is running.", diagnostics: `oldest due ${new Date(row.nextSettleAt).toISOString()}`, source, since: row.nextSettleAt, attempts: row.settleAttempts };
    }
    return null;
  },
};

const messagingBilling: Detector = {
  check: "messaging_billing",
  everyMinutes: 10,
  async scan(ctx, now) {
    const out: Related[] = [];
    const unverified = await ctx.db
      .query("messagingCharges")
      .withIndex("by_settlement_next", (q) => q.eq("settlement", "unverified"))
      .take(200);
    out.push(...unverified.map((row) => ref("messagingCharges", row._id)));
    out.push(ref("platform", "messaging_unmetered"));
    for (const settlement of ["pending_confirm", "pending_release", "pending_track"] as const) {
      const overdue = await ctx.db
        .query("messagingCharges")
        .withIndex("by_settlement_next", (q) => q.eq("settlement", settlement).lt("nextSettleAt", now - SETTLE_OVERDUE))
        .take(50);
      out.push(...overdue.map((row) => ref("messagingCharges", row._id)));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    // One incident, raised once, for as long as production sends for free with no reason recorded. It closes
    // by itself when MESSAGING_BILLING is on or MESSAGING_BILLING_SUBSIDY_NOTE says why (lib/operations/readiness.ts).
    if (source.table === "platform" && source.id === "messaging_unmetered") {
      if (!unmeteredWithoutReason()) return null;
      return {
        key: "messaging_unmetered",
        kind: "messaging_unmetered",
        area: "platform",
        severity: "high",
        state: "needs_staff",
        title: "Messages are not being charged",
        impact: `${UNMETERED_WARNING} Every company's texts and emails are free while MESSAGING_BILLING is off on the production backend.`,
        nextAction: "Decide with the owner. To charge: follow the rollout order in docs/billing/03-messaging-billing.md. To keep it free on purpose: set MESSAGING_BILLING_SUBSIDY_NOTE to what was approved, by whom, and until when.",
        diagnostics: "MESSAGING_BILLING is not \"on\"; MESSAGING_BILLING_SUBSIDY_NOTE is empty.",
        source,
        since: now,
        attempts: 0,
      };
    }
    const row = await load(ctx, "messagingCharges", source);
    if (!row) return null;
    if (row.settlement === "unverified") {
      return { key: `messaging_settlement_unverified:${row.companyId}`, kind: "messaging_settlement_unverified", area: "billing", companyId: row.companyId, provider: "autumn", severity: "medium", state: "needs_staff", title: "A messaging charge is unsettled", impact: "The message itself is unaffected; only its charge could not be confirmed after every retry. It will not be sent again.", nextAction: "Compare with Autumn's record, then settle the charge.", diagnostics: `charge ${row._id} (${row.state})${row.settleProblem ? ` · ${row.settleProblem.slice(0, 200)}` : ""}`, source, since: row.updatedAt, attempts: row.settleAttempts, plural: (n) => ({ title: `${many(n, "messaging charge is", "messaging charges are")} unsettled`, impact: "The messages are unaffected; only their charges could not be confirmed after every retry. None will be sent again." }) };
    }
    if ((row.settlement === "pending_confirm" || row.settlement === "pending_release" || row.settlement === "pending_track") && row.nextSettleAt !== undefined && row.nextSettleAt < now - SETTLE_OVERDUE) {
      return { key: "messaging_settlement_overdue", kind: "messaging_settlement_overdue", area: "platform", provider: "autumn", severity: "high", state: "needs_staff", title: "Messaging settlements are overdue", impact: "Messaging holds are waiting to be settled. Owners' messaging balances may be off until they are.", nextAction: "Check that the “messaging charges settle and recover” job is running.", diagnostics: `oldest due ${new Date(row.nextSettleAt).toISOString()}`, source, since: row.nextSettleAt, attempts: row.settleAttempts };
    }
    return null;
  },
};

const messagingAttention: Detector = {
  check: "messaging_attention",
  everyMinutes: 10,
  async scan(ctx) {
    const rows = await ctx.db
      .query("messagingAttention")
      .withIndex("by_resolved_at", (q) => q.eq("resolvedAt", 0))
      .take(200);
    return rows.map((row) => ref("messagingAttention", row._id));
  },
  async evaluate(ctx, source) {
    const row = await load(ctx, "messagingAttention", source);
    if (!row || row.resolvedAt !== 0) return null;
    if (row.kind === "overdraft_floor") {
      return { key: `messaging_overdraft_floor:${row._id}`, kind: "messaging_overdraft_floor", area: "billing", companyId: row.companyId, severity: "high", state: "needs_staff", title: "Messaging balance reached the overdraft floor", impact: "Incoming texts took the balance to its floor. Outgoing texts wait for funds; incoming texts, opt-outs and delivery reports keep working.", nextAction: "Review the account and resolve it in Staff › Messaging.", diagnostics: row.detail.slice(0, 300), source, since: row.at, attempts: 0 };
    }
    return { key: `messaging_inbound_spike:${row._id}`, kind: "messaging_inbound_spike", area: "communications", companyId: row.companyId, severity: "medium", state: "needs_staff", title: "Unusual burst of incoming texts", impact: "Many texts arrived at once; it may be abuse. Each one is still processed and opt-outs are honored.", nextAction: "Review the traffic and resolve it in Staff › Messaging.", diagnostics: row.detail.slice(0, 300), source, since: row.at, attempts: 0 };
  },
};

/**
 * Contractor pay over Stripe Connect (convex/connectPay.ts). The first two are money that is really out of place in the
 * account Selestial keeps for it, so a person has to act; the third is a run that should have moved and hasn't.
 */
const contractorPay: Detector = {
  check: "contractor_pay",
  everyMinutes: 10,
  async scan(ctx) {
    const banks = (await ctx.db.query("connectBanks").withIndex("by_owed", (q) => q.gt("owedCents", 0)).take(100)).map((row) => ref("connectBanks", row._id));
    const runs = [];
    const now = Date.now();
    // One stopped because the account pays out by itself: nobody was charged, and nobody can be until it is put right.
    for (const row of await ctx.db.query("payReleaseBatches").withIndex("by_collection", (q) => q.eq("collection.state", "failed")).order("desc").take(100)) if (row.stopped?.code === "payouts_automatic" && now - row.stopped.at < 3 * DAY) runs.push(row);
    for (const state of ["asked", "processing", "held", "paying", "returning"] as const) runs.push(...(await ctx.db.query("payReleaseBatches").withIndex("by_collection", (q) => q.eq("collection.state", state)).take(100)));
    return [...banks, ...runs.map((row) => ref("payReleaseBatches", row._id))];
  },
  async evaluate(ctx, source, now) {
    const bank = await load(ctx, "connectBanks", source);
    if (bank) {
      if (!bank.owedCents) return null;
      return { key: `contractor_pay_owed:${bank.companyId}`, kind: "contractor_pay_owed", area: "billing", companyId: bank.companyId, provider: "stripe", severity: "high", state: "needs_staff", title: "A bank took back contractor pay after it was paid", impact: `Selestial's contractor pay account is short ${centsText(bank.owedCents)}, which this company owes. Contractors keep their pay, and the company can't start another run.`, nextAction: "Agree with the company how it settles this, then record it with connectPay:settleOwed (docs/finance/connect-pay.md).", source, since: bank.updatedAt, attempts: 0 };
    }
    const run = await load(ctx, "payReleaseBatches", source);
    const c = run?.collection;
    if (!run || !c) return null;
    if ((c.payoutsAutoAt !== undefined && c.state !== "done" && c.state !== "failed") || (run.stopped?.code === "payouts_automatic" && now - run.stopped.at < 3 * DAY))
      return { key: "contractor_pay_payouts_automatic", kind: "contractor_pay_payouts_automatic", area: "billing", companyId: run.companyId, provider: "stripe", severity: "critical", state: "needs_staff", title: "Contractors' money could leave Selestial's Stripe account by itself", impact: "Stripe says this account pays out automatically, so money waiting for contractors could go to Selestial's bank. No new pay run can charge a bank until this is fixed.", nextAction: "In Stripe, open Settings, Payouts, and set the schedule to manual. Then check that no payout has gone out since contractors' money arrived.", source: ref("payReleaseBatches", run._id), since: c.payoutsAutoAt ?? run.stopped!.at, attempts: 0 };
    if (c.state === "returning" && c.returned?.state === "failed" && !c.bounced)
      return { key: `contractor_pay_return_failed:${run._id}`, kind: "contractor_pay_return_failed", area: "billing", companyId: run.companyId, provider: "stripe", severity: "high", state: "needs_staff", title: "Money collected for contractor pay wasn't returned", impact: `${centsText(c.returned.cents)} belongs to this company and is still in Selestial's contractor pay account.`, nextAction: "Check the charge's refunds in Stripe. If none is there, return it by hand and tell the company (docs/finance/connect-pay.md).", source, since: c.returned.at, attempts: 1 };
    // Money that should have moved: no answer about the charge for an hour, about ten bank days on its way, or two days past the day contractors were due.
    const since = c.state === "asked" ? c.askedAt! + HOUR : c.state === "processing" ? c.askedAt! + 14 * DAY : c.state === "held" || c.state === "paying" ? (c.payFrom ?? now) + 2 * DAY : c.state === "returning" ? c.returned!.at + 10 * DAY : now;
    if (now > since && c.own)
      return { key: `contractor_pay_stuck:${run._id}`, kind: "contractor_pay_stuck", area: "billing", companyId: run.companyId, provider: "stripe", severity: "high", state: "waiting_owner", title: "A contractor pay run isn't moving", impact: `${centsText(c.cents)} was approved from the company's own Stripe balance and the run hasn't finished. Who was paid and who wasn't is on the run.`, nextAction: "Check that COMPANY_STRIPE_PAY_SEND is still set. If it is, the company's Stripe key was most likely removed or changed: ask the Owner to open Bank transfers and connect the same account again (docs/finance/own-stripe-pay.md).", diagnostics: `state=${c.state}`, source, since, attempts: 1 };
    if (now > since)
      return { key: `contractor_pay_stuck:${run._id}`, kind: "contractor_pay_stuck", area: "billing", companyId: run.companyId, provider: "stripe", severity: c.state === "asked" ? "medium" : "high", state: c.state === "asked" ? "recovering" : "needs_staff", title: "A contractor pay run isn't moving", impact: c.state === "asked" ? "The company's bank may or may not have been charged. Nobody is paid until it is known, and it is never charged twice." : `${centsText(c.cents)} was collected for this run and it hasn't finished.`, nextAction: "Check that CONNECT_PAY_SEND and CONNECT_PAY_KEY are still set, and Stripe's status page. Then look for the run's ID in Stripe (docs/finance/connect-pay.md).", diagnostics: `state=${c.state}`, source, since, attempts: 1 };
    return null;
  },
};

// ── Company deletion (convex/companyDeletion.ts) ──────────────────────────────────────────────────

/** A deletion request this close to its due date and not completed needs a person. */
export const DELETION_DUE_WARNING = 14 * DAY;
/** A running deletion that has made no progress for this long has stopped. */
const DELETION_STALLED = HOUR;
const OPEN_REQUEST: readonly Doc<"trustRequests">["status"][] = ["received", "verifying", "in_progress", "waiting_on_requester", "routed_to_business"];
const dueAt = (dueOn: string) => Date.parse(`${dueOn}T00:00:00Z`);

const companyDeletions: Detector = {
  check: "company_deletion",
  everyMinutes: 60,
  async scan(ctx, now) {
    const out: Related[] = [];
    for (const status of OPEN_REQUEST) {
      const rows = await ctx.db
        .query("trustRequests")
        .withIndex("by_kind_status_received", (q) => q.eq("kind", "privacy").eq("status", status))
        .take(200);
      for (const row of rows) if (row.subtype === "deletion" && row.companyId && row.dueOn && dueAt(row.dueOn) - now <= DELETION_DUE_WARNING) out.push(ref("trustRequests", row._id));
    }
    for (const status of ["failed", "running"] as const) {
      for (const row of await ctx.db.query("companyDeletions").withIndex("by_status", (q) => q.eq("status", status)).take(50)) out.push(ref("companyDeletions", row._id));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    const request = await load(ctx, "trustRequests", source);
    if (request) {
      if (request.subtype !== "deletion" || !request.companyId || !request.dueOn || !OPEN_REQUEST.includes(request.status)) return null;
      const due = dueAt(request.dueOn);
      if (due - now > DELETION_DUE_WARNING) return null;
      const overdue = due <= now;
      return {
        key: `company_deletion_due:${request._id}`,
        kind: "company_deletion_due",
        area: "platform",
        companyId: request.companyId,
        severity: overdue ? "critical" : "high",
        state: "needs_staff",
        title: overdue ? "A company deletion is overdue" : "A company deletion is due within 14 days",
        impact: `The Privacy Notice promises a leaving company's records are deleted within 90 days. Request ${request.reference} is due ${request.dueOn} and is not completed.`,
        nextAction: "Open the request in Staff › Requests, clear the preconditions and start the deletion.",
        source,
        since: due - DELETION_DUE_WARNING,
        attempts: 0,
      };
    }
    const deletion = await load(ctx, "companyDeletions", source);
    if (!deletion) return null;
    const stalled = deletion.status === "running" && now - (deletion.lastProgressAt ?? deletion.startedAt ?? now) > DELETION_STALLED;
    if (deletion.status !== "failed" && !stalled) return null;
    const last = deletion.errors[deletion.errors.length - 1];
    return {
      key: `company_deletion_failed:${deletion._id}`,
      kind: "company_deletion_failed",
      area: "platform",
      companyId: deletion.companyId,
      severity: "high",
      state: "needs_staff",
      title: deletion.status === "failed" ? "A company deletion run failed" : "A company deletion run has stopped",
      impact: "The company is closed to everyone but its records are only partly deleted.",
      nextAction: "Read the error on the request, fix the cause, then resume the deletion from the request page. It continues where it stopped.",
      diagnostics: last ? `${last.table ?? deletion.phase}: ${last.message.slice(0, 200)}` : `phase ${deletion.phase}`,
      source,
      since: deletion.lastProgressAt ?? deletion.startedAt ?? deletion.createdAt,
      attempts: deletion.attempts,
    };
  },
};

/** Below this, the Telnyx account warns (TELNYX_BALANCE_ALERT_DOLLARS, default $50). Telnyx refuses campaign filings under $30. */
export function telnyxBalanceFloor(): number {
  const dollars = Number(process.env.TELNYX_BALANCE_ALERT_DOLLARS);
  return Math.round((Number.isFinite(dollars) && dollars > 0 ? dollars : 50) * 10_000);
}

/** The Testing Center's checks that have run here. None on production. */
async function checkedScenarios(ctx: QueryCtx): Promise<string[]> {
  const rows = await ctx.db.query("testRuns").withIndex("by_started").order("desc").take(60);
  return [...new Set(rows.map((row) => row.scenario))];
}

/** A sandbox check whose latest run failed: one incident per check, closed by itself when it passes again. */
async function failedCheck(ctx: QueryCtx, source: Related): Promise<Finding | null> {
  const row = await ctx.db
    .query("testRuns")
    .withIndex("by_scenario", (q) => q.eq("scenario", source.id))
    .order("desc")
    .first();
  if (!row || row.status !== "failed") return null;
  return {
    key: `sandbox_check:${row.scenario}`,
    kind: "sandbox_check_failed",
    area: "agents",
    severity: "medium",
    state: "needs_staff",
    title: `Sandbox check failed: ${row.scenario.replace(/_/g, " ")}`,
    impact: "Something the product promises didn't hold on the sandbox. No customer is affected by the check itself; the same code may be live.",
    nextAction: "Open Operations › Testing Center, read the stage it stopped at, fix it, then run it again.",
    diagnostics: (row.reason ?? "no detail").slice(0, 300),
    source,
    since: row.startedAt,
    attempts: row.attempt,
  };
}

/** A provider paused by its breaker: open while it stays paused, resolved by the first send that goes through. */
async function pausedProvider(ctx: QueryCtx, source: Related, now: number): Promise<Finding | null> {
  const row = await ctx.db
    .query("providerBreakers")
    .withIndex("by_provider", (q) => q.eq("provider", source.id))
    .first();
  if (!row || row.state !== "open") return null;
  // The agents' model (agents/runtime/takeover.ts): nothing is held; the older workflows do the automatic work meanwhile.
  if (row.provider === "agent_model") {
    return {
      key: "provider:agent_model:paused",
      kind: "provider_paused",
      area: "communications",
      provider: row.provider,
      severity: "high",
      state: "waiting_provider",
      title: "The agents' AI model isn't answering",
      impact: "Runs fail one after another. New automatic work goes to the built-in workflows meanwhile; work a person asks an agent for fails with the reason.",
      nextAction: "Open Key health and check the AI keys, then the model provider's status page. Agents take work again by themselves once a run gets an answer.",
      diagnostics: `${row.failures} failures in a row; last: ${row.lastProblem ?? "no detail"}`.slice(0, 300),
      source,
      since: row.openedAt ?? row.updatedAt,
      attempts: row.opens,
    };
  }
  const name = row.provider.charAt(0).toUpperCase() + row.provider.slice(1);
  const next = row.probeAt && row.probeAt > now ? `The next test send is in ${ago(row.probeAt - now)}.` : "A test send is due now.";
  return {
    key: `provider:${row.provider}:paused`,
    kind: "provider_paused",
    area: "communications",
    provider: row.provider,
    severity: "high",
    state: "waiting_provider",
    title: `${name} isn't answering: sends to it are paused`,
    impact: `Texts or emails through ${name} wait with their words kept instead of failing. ${next} They resume by themselves when one goes through, each checked again before it goes.`,
    nextAction: `Check ${name}'s status page. Nothing to change in Selestial: held sends resume by themselves. Don't move companies to another provider.`,
    diagnostics: `${row.failures} failures in a row, ${row.opens} test send(s) failed; last: ${row.lastProblem ?? "no detail"}`.slice(0, 300),
    source,
    since: row.openedAt ?? row.updatedAt,
    attempts: row.opens,
  };
}

/** An AI provider refusing Selestial's requests because of the account. Open until a request goes through again. */
async function exhaustedAccount(ctx: QueryCtx, source: Related): Promise<Finding | null> {
  const provider = WATCHED_ACCOUNTS.find((name) => name === source.id);
  const row = provider ? await accountState(ctx, provider) : null;
  if (!provider || row?.outcome !== "refused") return null;
  const name = PROVIDER_NAMES[provider];
  return {
    key: `provider:${provider}:account`,
    kind: "ai_account_exhausted",
    area: "platform",
    provider,
    severity: "high",
    state: "needs_staff",
    title: `${name} is out of credit or over a limit`,
    impact: "No company can make or edit images in Creative Studio until this is fixed. Chat can't search a person's drafts, and agents work without related memories. No company is charged for an image that failed.",
    nextAction: `In ${name}'s billing settings, for the organization that owns this backend's key, add credit or raise the spend limit, and turn on auto-recharge. The next hourly check, or the next image that works, clears this.`,
    diagnostics: "The exact code is in the backend logs, on the line \"AI provider refused a request\".",
    source,
    since: row.at,
    attempts: 0,
  };
}

/**
 * Selestial's own provider accounts, from the hourly read-only probe (convex/providerHealth.ts). The source
 * is the provider, not one probe, so the incident always reads the latest answer and clears once Telnyx
 * answers well again.
 */
const providerHealth: Detector = {
  check: "provider_health",
  everyMinutes: 15,
  scan: async (ctx) => {
    const latest = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "provider_probe"))
      .order("desc")
      .first();
    // A sending provider its circuit breaker paused for everyone (lib/providerBreaker.ts).
    const paused = await ctx.db
      .query("providerBreakers")
      .withIndex("by_state", (q) => q.eq("state", "open"))
      .take(20);
    return [...(latest ? [ref("opsSignals", "telnyx")] : []), ...paused.map((row) => ref("providerBreakers", row.provider)), ...WATCHED_ACCOUNTS.map((name) => ref("aiAccounts", name)), ...(await checkedScenarios(ctx)).map((key) => ref("testRuns", key))];
  },
  evaluate: async (ctx, source, now) => {
    if (source.table === "providerBreakers") return pausedProvider(ctx, source, now);
    if (source.table === "testRuns") return failedCheck(ctx, source);
    if (source.table === "aiAccounts") return exhaustedAccount(ctx, source);
    if (source.table !== "opsSignals" || source.id !== "telnyx") return null;
    const recent = (
      await ctx.db
        .query("opsSignals")
        .withIndex("by_kind_at", (q) => q.eq("kind", "provider_probe").gt("at", now - 6 * HOUR))
        .order("desc")
        .take(10)
    ).filter((row) => row.source === "telnyx");
    const latest = recent[0];
    if (!latest) return null;
    const base = { area: "platform" as const, provider: "telnyx", source, since: latest.at, attempts: recent.length };
    if (latest.outcome === "refused") {
      const firstRefused = recent.find((row, i) => row.outcome === "refused" && recent[i + 1]?.outcome !== "refused") ?? latest;
      return {
        ...base,
        key: "provider:telnyx:key",
        kind: "telnyx_key_refused",
        severity: "critical",
        state: "needs_staff",
        title: "Telnyx refuses Selestial's API key",
        impact: "No company can text, buy a number or register: every Telnyx call is refused. Incoming texts still arrive.",
        nextAction: "In Telnyx, create a new API v2 key (it starts with KEY), then set TELNYX_API_KEY on this backend. The next hourly check clears this.",
        diagnostics: latest.detail.slice(0, 200),
        since: firstRefused.at,
      };
    }
    if (latest.outcome === "unreachable" && recent[1]?.outcome === "unreachable") {
      return {
        ...base,
        key: "provider:telnyx:reach",
        kind: "telnyx_unreachable",
        severity: "high",
        state: "waiting_provider",
        title: "Telnyx hasn't answered two checks in a row",
        impact: "Texts may be waiting or unconfirmed until Telnyx answers again; they are not sent twice.",
        nextAction: "Check status.telnyx.com. Nothing to change in Selestial unless Telnyx reports a problem with the account.",
        diagnostics: latest.detail.slice(0, 200),
        since: recent[1].at,
      };
    }
    const floor = telnyxBalanceFloor();
    if (latest.outcome === "ok" && latest.balanceUnits !== undefined && latest.balanceUnits < floor) {
      const dollars = (latest.balanceUnits / 10_000).toFixed(2);
      return {
        ...base,
        key: "provider:telnyx:balance",
        kind: "telnyx_balance_low",
        severity: latest.balanceUnits < 100_000 ? "critical" : "high",
        state: "needs_staff",
        title: `Telnyx account has $${dollars} left`,
        impact: "When it runs out, every company's texts stop. Telnyx also refuses new campaign filings below $30.",
        nextAction: "Add funds in Telnyx (Billing). The next hourly check clears this.",
        diagnostics: `available $${dollars}, warning below $${(floor / 10_000).toFixed(2)}`,
      };
    }
    return null;
  },
};

/**
 * Selestial's own texts in the last hour (convex/platformSms.ts): sign-in codes refused by the limits in
 * bulk (likely SMS pumping or a script), the platform circuit breaker tripping, or Selestial's codes and
 * notices failing to send. Read from records only; never a phone number or a code.
 */
const platformSms: Detector = {
  check: "platform_sms",
  everyMinutes: 10,
  scan: async (ctx, now) => {
    const recent = await ctx.db
      .query("platformMessages")
      .withIndex("by_kind_queued", (q) => q.eq("kind", "auth_code").gt("queuedAt", now - HOUR))
      .first();
    return recent ? [ref("platformMessages", "codes"), ref("platformMessages", "delivery")] : [];
  },
  evaluate: async (ctx, source, now) => {
    if (source.table !== "platformMessages") return null;
    const codes = await ctx.db
      .query("platformMessages")
      .withIndex("by_kind_queued", (q) => q.eq("kind", "auth_code").gt("queuedAt", now - HOUR))
      .take(2000);
    if (codes.length === 0) return null;
    const base = { area: "platform" as const, provider: "telnyx", source, since: codes[0].queuedAt, attempts: codes.length };
    if (source.id === "codes") {
      const limited = codes.filter((row) => row.refusal === "destination_limit" || row.refusal === "person_limit" || row.refusal === "number_block_limit" || row.refusal === "unsupported_route");
      const breaker = codes.some((row) => row.refusal === "platform_limit");
      if (!breaker && limited.length < 20) return null;
      return {
        ...base,
        key: "platform:verification_abuse",
        kind: "verification_abuse",
        severity: breaker ? "critical" : "high",
        state: "needs_staff",
        title: breaker ? "Sign-in code texts hit the platform's hourly limit" : `${limited.length} sign-in code texts refused by limits in the last hour`,
        impact: breaker ? "New sign-in codes aren't texted until the hour passes; people can still use their other sign-in methods." : "Someone may be requesting codes in bulk (SMS pumping). Refused codes cost nothing.",
        nextAction: "Look at the refusals by reason in Operations. If it's abuse, tighten Clerk's SMS country list or bot protection; if it's real demand, raise PLATFORM_SMS_CODES_PER_HOUR.",
        diagnostics: `${codes.length} code requests, ${limited.length} refused by limits${breaker ? ", circuit breaker tripped" : ""}`,
      };
    }
    const tried = codes.filter((row) => row.status !== "not_sent" && row.status !== "queued");
    const bad = tried.filter((row) => row.status === "failed" || row.status === "unconfirmed");
    if (bad.length < 5 || bad.length * 2 < tried.length) return null;
    return {
      ...base,
      key: "platform:sms_failing",
      kind: "platform_sms_failing",
      severity: "critical",
      state: "needs_staff",
      title: `${bad.length} of ${tried.length} sign-in code texts failed in the last hour`,
      impact: "People asking for a code by text may not get one.",
      nextAction: "Check the code sender in Telnyx (its registration: Selestial's 10DLC campaign and number assignment, or toll-free verification; and its messaging profile). If it can't be fixed quickly, turn \"Delivered by Clerk\" back on for Clerk's SMS templates so Clerk sends codes itself.",
      diagnostics: `${tried.length} sent, ${bad.length} failed or unconfirmed`,
    };
  },
};

/**
 * An erasure of a client or cleaner from Company Knowledge whose step keeps failing. It is retried every hour and
 * never given up; staff are told so a person can see why. The incident names the job's id, never the person.
 */
const knowledgeErasures: Detector = {
  check: "knowledge_erasure",
  everyMinutes: 60,
  async scan(ctx) {
    const rows = await ctx.db.query("knowledgeErasures").withIndex("by_updated").take(200);
    return rows.filter((row) => row.resumed >= ERASURE_REPORT_AFTER).map((row) => ref("knowledgeErasures", row._id));
  },
  async evaluate(ctx, source) {
    const job = await load(ctx, "knowledgeErasures", source);
    if (!job || job.resumed < ERASURE_REPORT_AFTER) return null;
    return {
      key: `knowledge_erasure_stalled:${job._id}`,
      kind: "knowledge_erasure_stalled",
      area: "platform",
      companyId: job.companyId,
      severity: "high",
      state: "needs_staff",
      title: "Erasing a person from Company Knowledge keeps failing",
      impact: `An erasure the company asked for has stopped ${job.resumed} times at its ${job.phase} step, so some of that person's details may still be in Company Knowledge. It is retried every hour.`,
      nextAction: "Read the knowledgeErasure:step errors in the Convex logs for this job, fix the cause and let the hourly retry finish it.",
      diagnostics: `Job ${job._id}, phase ${job.phase}, restarted ${job.resumed} times.`,
      source,
      since: job.startedAt,
      attempts: job.resumed,
    };
  },
};

// ── Selestial's own screens ───────────────────────────────────────────────────────────────────────

/**
 * The same failure reported by several people's screens (convex/clientFailures.ts). One person on a bad
 * connection is not an incident; the same server failure for three people, or a connection failure in three
 * companies at once, is. Refusals working as intended (a rate limit, a missing permission) are never counted.
 *
 * Where one person's failure stops them (lib/failures.ts BLOCKING_AREAS), a single server or unnamed failure goes to
 * staff. Its incident is per area and kind, not per route, so however many addresses it is reported from it is one
 * incident and one alert.
 *
 * All this check knows is what was reported in the last half hour. When reports stop it closes as "no further
 * reports", never as fixed: the person may simply have left (`evidence: "reports"`).
 */
const CLIENT_WINDOW = 30 * MINUTE;
const CLIENT_PEOPLE = 3;
const CLIENT_COMPANIES_NETWORK = 3;
const CLIENT_ESCALATE_COMPANIES = 3;

/** What the person couldn't do, for staff. */
const BLOCKED_WORDS: Record<string, string> = {
  "setup.save": "Setup couldn't be saved",
  "setup.action": "A setup step failed",
  "app.render": "A workspace screen couldn't open",
  "signup.company": "A company couldn't be created",
  "form.booking": "A booking couldn't be started",
  "form.booking_agreement": "A booking agreement couldn't be signed",
  "form.booking_send": "A booking couldn't be sent",
  "form.application": "A job application couldn't be started",
  "form.application_send": "A job application couldn't be sent",
  "form.texts": "A text sign-up couldn't be saved",
};
const KEPT_WORDS: Record<string, string> = {
  "setup.save": "Their edits are kept on their device, and in their account when it can be reached.",
  "setup.action": "What they had saved is unchanged.",
  "form.booking_send": "What they entered is kept on their booking link.",
  "form.application_send": "What they saved is kept on their application link.",
};

async function clientSignals(ctx: QueryCtx, now: number) {
  return ctx.db
    .query("opsSignals")
    .withIndex("by_kind_at", (q) => q.eq("kind", "client_failure").gt("at", now - CLIENT_WINDOW))
    .take(1000);
}

const clientFailures: Detector = {
  check: "client_failures",
  everyMinutes: 5,
  evidence: "reports",
  async scan(ctx, now) {
    const rows = await clientSignals(ctx, now);
    return [...new Set(rows.map((row) => row.source))].map((fingerprint) => ref("client", fingerprint));
  },
  async evaluate(ctx, source, now) {
    if (source.table !== "client") return null;
    const parsed = parseFingerprint(source.id);
    if (!parsed || !WATCHED_KINDS.has(parsed.kind)) return null;
    const mine = (await clientSignals(ctx, now)).filter((row) => row.source === source.id);
    if (!mine.length) return null;
    const asked = mine.flatMap((row) => (row.reference ? [row.reference] : []));
    const diagnostics = `${source.id}; ${many(mine.length, "report", "reports")}; last ${new Date(Math.max(...mine.map((row) => row.at))).toISOString()}; codes ${[...new Set(mine.map((row) => row.detail))].join(", ")}${asked.length ? `; asked for help, references ${asked.slice(-5).join(", ")}` : ""}`;
    if (blocksOnePerson(parsed.area, parsed.kind)) {
      const title = BLOCKED_WORDS[parsed.area] ?? `${parsed.area} failed`;
      const how = parsed.kind === "server" ? "Selestial's server failed" : "The screen couldn't name the failure";
      return {
        key: `client_failure_blocking:${parsed.area}|${parsed.kind}`,
        kind: "client_failure_blocking",
        area: "platform",
        severity: "high",
        state: "needs_staff",
        title,
        impact: [`${how} on ${parsed.route}, reported ${many(mine.length, "time", "times")} in the last 30 minutes. Someone may be stopped there.`, KEPT_WORDS[parsed.area]].filter(Boolean).join(" "),
        nextAction: "Read the backend logs for this route at the time of the last report, and try the same step in a test workspace. If reports stop, this closes as “no further reports”: confirm the step works before calling it fixed.",
        diagnostics,
        source,
        since: mine[0].at,
        attempts: 0,
        count: mine.length,
        plural: (n) => ({ title, impact: [`${how} on ${n} different pages in the last 30 minutes. Someone may be stopped there.`, KEPT_WORDS[parsed.area]].filter(Boolean).join(" ") }),
      };
    }
    const people = new Set(mine.map((row) => row.reporter)).size;
    const companies = new Set(mine.map((row) => row.workspace)).size;
    const enough = parsed.kind === "network" ? companies >= CLIENT_COMPANIES_NETWORK : people >= CLIENT_PEOPLE;
    if (!enough) return null;
    const kindWords = parsed.kind === "network" ? "couldn't reach Selestial" : parsed.kind === "server" ? "got a server error" : "failed in a way the screen couldn't name";
    return {
      key: `client_failure_repeated:${source.id}`,
      kind: "client_failure_repeated",
      area: "platform",
      severity: companies >= CLIENT_ESCALATE_COMPANIES ? "high" : "medium",
      state: companies >= CLIENT_ESCALATE_COMPANIES ? "needs_staff" : "investigating",
      title: `${parsed.area} ${kindWords} for ${many(people, "person", "people")}`,
      impact: `${many(people, "person", "people")} in ${many(companies, "company", "companies")} hit the same failure on ${parsed.route} in the last 30 minutes. The screen could only report it, so they may not have seen what failed.`,
      nextAction: "Open the route in a test workspace and read the backend logs for the functions it calls. This closes as “no further reports” 30 minutes after the last one, which is not proof it was fixed.",
      diagnostics,
      source,
      since: mine[0].at,
      attempts: 0,
      count: mine.length,
    };
  },
};

// ── Paying Selestial from the billing workspace ──────────────────────────────────────────────────

/**
 * A plan payment whose outcome is unknown (Stripe's answer was lost) is checked with Stripe every 15 minutes by
 * reconcilePayments. Still unknown an hour later, a person looks: the Owner is told it is being checked and is
 * never offered to pay twice, so it must not wait forever. A bank debit normally settles within a few business
 * days; still processing after ten, it is worth a look too.
 */
const PAYMENT_UNKNOWN_AFTER = HOUR;
const PAYMENT_PROCESSING_AFTER = 10 * DAY;

const planPayments: Detector = {
  check: "plan_payments",
  everyMinutes: 15,
  async scan(ctx, now) {
    const unknown = await ctx.db
      .query("billingRequests")
      .withIndex("by_status_updated", (q) => q.eq("status", "unconfirmed").lt("updatedAt", now - PAYMENT_UNKNOWN_AFTER))
      .take(50);
    const slow = await ctx.db
      .query("billingRequests")
      .withIndex("by_status_updated", (q) => q.eq("status", "processing").lt("updatedAt", now - PAYMENT_PROCESSING_AFTER))
      .take(50);
    // Credit packs and messaging funds left reconciling: two identical purchases and paid invoices nobody can tell apart.
    const ambiguous = await ctx.db
      .query("billingIntents")
      .withIndex("by_reconcile", (q) => q.eq("reconcile", "ambiguous"))
      .take(50);
    // Paid on the provider's page, or for another amount, and Autumn's record hasn't followed after every read (convex/billingHosted.ts).
    const stuck = await ctx.db
      .query("billingIntents")
      .withIndex("by_reconcile", (q) => q.eq("reconcile", "stuck"))
      .take(50);
    return [...[...unknown, ...slow].filter((row) => row.kind === "pay_invoice").map((row) => ref("billingRequests", row._id)), ...[...ambiguous, ...stuck].map((row) => ref("billingIntents", row._id))];
  },
  async evaluate(ctx, source, now) {
    if (source.table === "billingIntents") {
      const intent = await load(ctx, "billingIntents", source);
      if (!intent || intent.reconcile === undefined || (intent.reconcile === "ambiguous" && intent.paidAt !== undefined) || intent.fulfilledAt !== undefined) return null;
      if (intent.reconcile === "stuck")
        return {
          key: `purchase_not_applied:${intent._id}`,
          kind: "purchase_not_applied",
          area: "billing",
          companyId: intent.companyId,
          provider: "autumn",
          severity: "high",
          state: "needs_staff",
          title: "A payment was made and its plan or credits haven't arrived",
          impact: "The Owner paid, or finished the payment page, and Autumn's record doesn't show what was bought (or shows a different amount). They keep the access they had, see “Checking your payment” and are asked not to pay again.",
          nextAction: "In Stripe and Autumn, find the company's invoice for this purchase and what it granted. Once Autumn is right, run billingHosted:recheck for the purchase: it only reads. Never charge again, and refund in Stripe only if nothing can be granted.",
          diagnostics: `purchase ${intent._id}, ${intent.kind}${intent.planId ? ` ${intent.planId}` : ""}${intent.quantity ? ` × ${intent.quantity}` : ""}, ${intent.paidAt ? "paid invoice found" : "no paid invoice found"}, created ${new Date(intent.createdAt).toISOString()}`,
          source,
          since: intent.updatedAt,
          attempts: 0,
        };
      return {
        key: `purchase_reconcile_ambiguous:${intent.companyId}`,
        kind: "purchase_reconcile_ambiguous",
        area: "billing",
        companyId: intent.companyId,
        provider: "autumn",
        severity: "high",
        state: "needs_staff",
        title: "A purchase can't be matched to one payment",
        impact: "Two identical purchases and their paid invoices can't be told apart, so neither was marked paid or granted from Selestial's side. The Owner sees “Checking your payment” and is asked not to buy again.",
        nextAction: "In Autumn and Stripe, compare the company's invoices and credit grants with its purchases in Staff › Finance. Credits are Autumn's balance: correct the balance there only if a payment has no grant, never twice.",
        diagnostics: `purchase ${intent._id}, ${intent.kind}${intent.quantity ? ` × ${intent.quantity}` : ""}, created ${new Date(intent.createdAt).toISOString()}`,
        source,
        since: intent.updatedAt,
        attempts: 0,
      };
    }
    const row = await load(ctx, "billingRequests", source);
    if (!row || row.kind !== "pay_invoice") return null;
    if (row.status === "unconfirmed" && row.updatedAt < now - PAYMENT_UNKNOWN_AFTER) {
      return {
        key: `plan_payment_unconfirmed:${row.companyId}`,
        kind: "plan_payment_unconfirmed",
        area: "billing",
        companyId: row.companyId,
        provider: "stripe",
        severity: "high",
        state: "needs_staff",
        title: "A plan payment's outcome is unknown",
        impact: "The Owner paid an invoice and Stripe's answer was lost. They are told it is being checked and are not offered to pay again. The workspace may stay locked until it settles.",
        nextAction: "Find the invoice in Stripe. If it was paid, the next check settles it; if not, tell the Owner it didn't go through and that they can pay again.",
        diagnostics: `request ${row._id}, invoice ${row.target ?? "unknown"}, checked ${row.checks ?? 0} times`,
        source,
        since: row.updatedAt,
        attempts: row.checks ?? 0,
      };
    }
    if (row.status === "processing" && row.updatedAt < now - PAYMENT_PROCESSING_AFTER) {
      return {
        key: `plan_payment_processing_long:${row.companyId}`,
        kind: "plan_payment_processing_long",
        area: "billing",
        companyId: row.companyId,
        provider: "stripe",
        severity: "medium",
        state: "waiting_provider",
        title: "A plan bank payment is still processing after 10 days",
        impact: "The workspace stays open provisionally while the bank debit settles. If the debit fails, the plan locks again and the Owner is told.",
        nextAction: "Check the payment in Stripe. A bank debit that is still pending there needs nothing; one that failed should already have reached Selestial by webhook.",
        diagnostics: `request ${row._id}, invoice ${row.target ?? "unknown"}, checked ${row.checks ?? 0} times`,
        source,
        since: row.updatedAt,
        attempts: row.checks ?? 0,
      };
    }
    return null;
  },
};

// ── Upload checks ─────────────────────────────────────────────────────────────────────────────────

/**
 * An upload is held until its check finishes (convex/lib/files/intake.ts). One whose scan failed three times is
 * held until someone asks for a new check; one still "checking" after half an hour lost its scheduled check.
 * Several held at once usually means the scanning service is down.
 */
const FILE_STUCK_AFTER = 30 * MINUTE;
const FILE_HELD_WITHIN = 7 * DAY;

const fileChecks: Detector = {
  check: "file_checks",
  everyMinutes: 15,
  async scan(ctx, now) {
    const held = await ctx.db
      .query("fileChecks")
      .withIndex("by_status_updated", (q) => q.eq("status", "scan_failed").gt("updatedAt", now - FILE_HELD_WITHIN))
      .take(100);
    const stuck = await ctx.db
      .query("fileChecks")
      .withIndex("by_status_updated", (q) => q.eq("status", "checking").lt("updatedAt", now - FILE_STUCK_AFTER))
      .take(100);
    return [...held, ...stuck].map((row) => ref("fileChecks", row._id));
  },
  async evaluate(ctx, source, now) {
    const row = await load(ctx, "fileChecks", source);
    if (!row || row.deletedAt !== undefined) return null;
    if (row.status === "scan_failed" && row.updatedAt > now - FILE_HELD_WITHIN) {
      return {
        key: "file_check_held",
        kind: "file_check_held",
        area: "platform",
        severity: "medium",
        state: "needs_staff",
        title: "An upload is held because its check didn't finish",
        impact: "The file is kept but can't be opened or used until a check finishes. The person was offered Try the check again and Upload it again.",
        nextAction: "Check that the scanning service (FILE_SCAN_URL) answers. Once it does, the person's retry, or a new upload, settles it.",
        diagnostics: `check ${row._id}, ${row.source}, ${row.reason ?? "no reason recorded"}`,
        source,
        since: row.updatedAt,
        attempts: row.attempts ?? 0,
        plural: (n) => ({ title: `${many(n, "upload is", "uploads are")} held because their check didn't finish`, impact: "These files are kept but can't be opened or used until a check finishes. Several at once usually means the scanning service is down." }),
      };
    }
    if (row.status === "checking" && row.updatedAt < now - FILE_STUCK_AFTER) {
      return {
        key: "file_check_stuck",
        kind: "file_check_stuck",
        area: "platform",
        severity: "medium",
        state: "needs_staff",
        title: "An upload's check never ran",
        impact: "The file shows as being checked and can't be opened. Its scheduled check was lost.",
        nextAction: "Check the scheduled jobs. Reading the file from an action brings its first check forward; a person can also upload it again.",
        diagnostics: `check ${row._id}, ${row.source}, attempts ${row.attempts ?? 0}`,
        source,
        since: row.updatedAt,
        attempts: row.attempts ?? 0,
        plural: (n) => ({ title: `${many(n, "upload's check", "uploads' checks")} never ran`, impact: "These files show as being checked and can't be opened. Their scheduled checks were lost." }),
      };
    }
    return null;
  },
};

// ── Background work ──────────────────────────────────────────────────────────────────────────────

/**
 * Scheduled functions (ctx.scheduler) that failed, read from Convex's own record of them (`_scheduled_functions`,
 * kept seven days). Only names and counts: a failure's error text can carry a customer's data, so it is never copied;
 * staff read it in the Convex dashboard's logs. One failure is noise; the same task failing several times within the
 * hour is an incident, and it closes an hour after the last failure. Reads the most recent jobs only (bounded): on
 * a very busy backend an older failure in the hour may be missed, never invented.
 */
const SCHEDULED_WINDOW = HOUR;
const SCHEDULED_FAILURES = 3;
const SCHEDULED_ESCALATE = 10;
const SCHEDULED_READ = 2000;

async function failedJobs(ctx: QueryCtx, now: number) {
  const recent = await ctx.db.system.query("_scheduled_functions").order("desc").take(SCHEDULED_READ);
  return recent.filter((job) => job.state.kind === "failed" && (job.completedTime ?? job.scheduledTime) > now - SCHEDULED_WINDOW);
}

const scheduledFunctions: Detector = {
  check: "scheduled_functions",
  everyMinutes: 15,
  async scan(ctx, now) {
    return [...new Set((await failedJobs(ctx, now)).map((job) => job.name))].map((name) => ref("scheduled", name));
  },
  async evaluate(ctx, source, now) {
    if (source.table !== "scheduled") return null;
    const mine = (await failedJobs(ctx, now)).filter((job) => job.name === source.id);
    if (mine.length < SCHEDULED_FAILURES) return null;
    const last = Math.max(...mine.map((job) => job.completedTime ?? job.scheduledTime));
    return {
      key: `scheduled_function_failing:${source.id}`,
      kind: "scheduled_function_failing",
      area: "platform",
      severity: mine.length >= SCHEDULED_ESCALATE ? "high" : "medium",
      state: "needs_staff",
      title: `Background task ${source.id} failed ${mine.length} times in the last hour`,
      impact: "Work this task does in the background (a send, a sync, a sweep or a follow-up) did not finish each time it failed. Where it retries on its own, it may catch up; where it doesn't, the work waits.",
      nextAction: `Read the logs for ${source.id} in the Convex dashboard. This closes on its own an hour after the last failure.`,
      diagnostics: `${source.id}; ${mine.length} failures in the last hour; last ${ago(now - last)} ago. Error text is not copied here.`,
      source,
      since: Math.min(...mine.map((job) => job.completedTime ?? job.scheduledTime)),
      attempts: mine.length,
    };
  },
};

// ── A company's AI cost ───────────────────────────────────────────────────────────────────────────

/**
 * The cost governor (lib/economics/governor.ts) keeps each paying company's AI cost for the month against a budget:
 * what the plan's price allows at a 75% gross margin after card fees. At 85% of it staff hear, so they can look at
 * the account before the margin is gone; past 100%, sooner. Nothing is limited and the company is never told: the
 * next move is a person's (suggest a credit pack or a larger plan, or find automation running in a loop).
 * Only rows the governor kept are read, so this finds nothing while COST_GOVERNOR=off.
 */
const USAGE_WATCH_BPS = 8_500;
const USAGE_OVER_BPS = 10_000;

const usageCost: Detector = {
  check: "usage_cost",
  everyMinutes: 60,
  async scan(ctx, now) {
    const rows = await ctx.db
      .query("costGovernorMonths")
      .withIndex("by_month_threshold", (q) => q.eq("month", monthOf(now)).gte("highestThresholdBps", USAGE_WATCH_BPS))
      .take(200);
    return rows.map((row) => ref("costGovernorMonths", row._id));
  },
  async evaluate(ctx, source, now) {
    const row = await load(ctx, "costGovernorMonths", source);
    if (!row || row.month !== monthOf(now) || row.budgetCents === null || row.budgetCents <= 0) return null;
    const spentCents = microsToCents(row.knownMicros);
    const usedBps = Math.floor((spentCents * 10_000) / row.budgetCents);
    if (usedBps < USAGE_WATCH_BPS) return null;
    if (await isInternalCompany(ctx, row.companyId)) return null;
    const over = usedBps >= USAGE_OVER_BPS;
    // When it crossed the threshold it is at now: kept by the governor, so a staff close holds until a higher one.
    const events = await ctx.db
      .query("costGovernorEvents")
      .withIndex("by_company_month", (q) => q.eq("companyId", row.companyId).eq("month", row.month))
      .take(200);
    const crossed = events.filter((event) => event.kind === "threshold" && event.thresholdBps !== null && event.thresholdBps <= usedBps).map((event) => event.at);
    const since = crossed.length > 0 ? Math.max(...crossed) : row.updatedAt;
    const unknown = row.unknownCalls > 0 ? ` ${many(row.unknownCalls, "call has", "calls have")} no known price, so the real cost is higher.` : "";
    return {
      key: `usage_cost_high:${row.companyId}:${row.month}`,
      kind: "usage_cost_high",
      area: "billing",
      companyId: row.companyId,
      severity: over ? "high" : "medium",
      state: "needs_staff",
      title: over ? `AI cost is past this month's budget (${bpsText(usedBps)})` : `AI cost is at ${bpsText(usedBps)} of this month's budget`,
      impact: `This company's AI cost so far in ${row.month} is ${centsText(spentCents)} against a budget of ${centsText(row.budgetCents)}, what its plan price allows at a 75% gross margin.${unknown} The monthly AI limit still stops it before $50, whatever it pays, and the company has not been told.`,
      nextAction:
        "Review the account in Staff › Platform economics. If the use is real and expected, suggest a larger plan to the Owner. Extra credits don't raise the monthly AI limit. If agents or automation repeat the same work, check their schedules. Close this with a note once reviewed; it opens again if the cost crosses a higher threshold.",
      diagnostics: `month ${row.month}, ${row.knownMicros} micros known, ${row.unknownCalls} unknown-cost calls, plan revenue ${row.revenueCents ?? "none"} cents, governor threshold ${row.highestThresholdBps ?? "none"} bps. ESTIMATED: list price, discounts not seen.`,
      source,
      since,
      attempts: 0,
    };
  },
};

/**
 * What the monthly AI ceiling wants someone to see (convex/aiBudget.ts): an open row there is an incident here, once for each
 * company, month and condition, and it closes when that row does. The page to act on it is Staff › Platform economics.
 */
const aiCeiling: Detector = {
  check: "ai_ceiling",
  everyMinutes: 15,
  async scan(ctx) {
    const rows = await ctx.db.query("aiBudgetIncidents").withIndex("by_state_last", (q) => q.eq("state", "open")).order("desc").take(200);
    return rows.filter((row) => row.severity !== "info").map((row) => ref("aiBudgetIncidents", row._id));
  },
  async evaluate(ctx, source) {
    const row = await load(ctx, "aiBudgetIncidents", source);
    if (!row || row.state !== "open" || row.severity === "info") return null;
    if (row.companyId && (await isInternalCompany(ctx, row.companyId))) return null;
    const stops = row.kind === "overrun" || row.kind === "blocked_adapter" || row.kind === "uncertain_start" || row.kind === "stale_rate";
    return {
      key: `ai_ceiling:${row._id}`,
      kind: "ai_ceiling_alert",
      area: "billing",
      ...(row.companyId ? { companyId: row.companyId } : {}),
      severity: row.severity === "urgent" ? "high" : "medium",
      state: "needs_staff",
      title: row.title,
      impact: `${row.detail} ${stops ? "That AI work doesn't run until this is settled." : ""}`.trim(),
      nextAction: `${row.next} Then mark it as handled in Staff › Platform economics.`,
      diagnostics: `${row.kind}, ${row.month}${row.amountMicros !== undefined ? `, ${centsText(microsToCents(row.amountMicros))}` : ""}, seen ${row.count}`,
      source,
      since: row.firstAt,
      attempts: 0,
    };
  },
};

// ── Turnstile on the public forms ─────────────────────────────────────────────────────────────────

/**
 * A Turnstile check that can't work as set up (convex/formVerification.ts): Cloudflare refuses the secret or the
 * request, or tokens keep arriving for another form or host. One incident per form and reason, however many
 * submissions show it. A refused secret closes at the form's next passed check; anything closes a day after its last sign.
 */
const VERIFICATION_WINDOW = DAY;
const VERIFICATION_WORDS: Partial<Record<VerificationReason, string>> = {
  secret_rejected: "Cloudflare refuses the Turnstile secret key",
  bad_request: "Cloudflare refuses the Turnstile request",
  misconfigured: "the Turnstile settings are incomplete",
  wrong_action: "Turnstile tokens arrive for another form",
  wrong_host: "Turnstile tokens arrive from another host",
};

const formVerification: Detector = {
  check: "form_verification",
  everyMinutes: 5,
  async scan(ctx, now) {
    const rows = await ctx.db
      .query("formVerificationDays")
      .withIndex("by_day_outcome", (q) => q.gte("day", dayOf(now - VERIFICATION_WINDOW)))
      .take(2000);
    const watched: readonly string[] = [...SETTINGS_REASONS, ...MISMATCH_REASONS];
    return [...new Set(rows.filter((row) => watched.includes(row.reason)).map((row) => `${row.form}:${row.reason}`))].map((id) => ref("formVerification", id));
  },
  async evaluate(ctx, source, now) {
    if (source.table !== "formVerification") return null;
    const [form, reason] = source.id.split(":");
    const known = VERIFIED_FORMS.find((name) => name === form);
    if (!known) return null;
    const rows = await ctx.db
      .query("formVerificationDays")
      .withIndex("by_form_day", (q) => q.eq("form", known).gte("day", dayOf(now - VERIFICATION_WINDOW)))
      .take(2000);
    const bad = rows.filter((row) => row.reason === reason && row.lastAt > now - VERIFICATION_WINDOW);
    if (!bad.length) return null;
    const seen = bad.reduce((sum, row) => sum + row.count, 0);
    const last = Math.max(...bad.map((row) => row.lastAt));
    const settings = (SETTINGS_REASONS as readonly string[]).includes(reason);
    if (settings && rows.some((row) => row.outcome === "passed" && row.lastAt > last)) return null;
    if (!settings && seen < MISMATCH_ALERT_AT) return null;
    const refused = bad.some((row) => row.business === "not_submitted");
    const words = VERIFICATION_WORDS[reason as VerificationReason] ?? reason;
    return {
      key: `form_verification_misconfigured:${form}:${reason}`,
      kind: "form_verification_misconfigured",
      area: "platform",
      provider: "cloudflare",
      severity: refused && settings ? "critical" : refused ? "high" : "medium",
      state: "needs_staff",
      title: `On the ${form.replace(/_/g, " ")} form, ${words}`,
      impact: refused ? "Real people may be refused by this form right now. They are asked to try again and nothing they sent is saved." : "Submissions are still being saved. The check's results can't be trusted, so don't turn enforcement on.",
      nextAction: refused ? "Roll the site back to the previous production deployment, or set TURNSTILE_MODE=off and redeploy. Then fix the setting (docs/website/03-cloudflare-rollout.md §4.5)." : "Check the Turnstile settings against the widget in Cloudflare (docs/website/03-cloudflare-rollout.md §4.5).",
      diagnostics: `${reason}; ${seen} counted since ${dayOf(now - VERIFICATION_WINDOW)}; hosts ${[...new Set(bad.map((row) => row.host))].join(", ")}; site ${bad.find((row) => row.lastAt === last)?.deployment}`,
      source,
      since: Math.min(...bad.map((row) => row.lastAt)),
      attempts: 0,
    };
  },
};

/** Selestial's own website, asked every five minutes (convex/siteWatch.ts). One missed answer is not an outage; two in a row are. */
const website: Detector = {
  check: "website",
  everyMinutes: 5,
  scan: async (ctx) => {
    const latest = await ctx.db.query("opsSignals").withIndex("by_kind_at", (q) => q.eq("kind", "site_probe")).order("desc").first();
    return latest ? [ref("opsSignals", "website")] : [];
  },
  evaluate: async (ctx, source, now) => {
    const recent = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "site_probe").gt("at", now - 6 * HOUR))
      .order("desc")
      .take(80);
    if (recent[0]?.outcome !== "unreachable" || recent[1]?.outcome !== "unreachable") return null;
    const up = recent.findIndex((row) => row.outcome === "ok");
    const failing = up === -1 ? recent : recent.slice(0, up);
    return {
      key: "platform:website",
      kind: "website_down",
      area: "platform",
      severity: "critical",
      state: "needs_staff",
      title: "Selestial's website isn't answering",
      impact: "Nobody can open Selestial, and customers' and cleaners' links don't open. Agents, texts and incoming messages go on.",
      nextAction: "Look at Vercel's status page and the latest deployment. If a release just went out, promote the last good one (docs/operations/11-disaster-recovery.md, 2.6).",
      diagnostics: recent[0].detail.slice(0, 200),
      source,
      since: failing[failing.length - 1].at,
      attempts: failing.length,
    };
  },
};

export const DETECTORS: readonly Detector[] = [
  agentWork,
  chatRuns,
  uncertainMessages,
  ownerNotices,
  stuckSends,
  inboundProcessing,
  mailboxes,
  google,
  connectors,
  quickbooks,
  companyAccounts,
  texting,
  aiBilling,
  messagingBilling,
  messagingAttention,
  contractorPay,
  companyDeletions,
  knowledgeErasures,
  providerHealth,
  platformSms,
  clientFailures,
  setupHealth,
  planPayments,
  fileChecks,
  scheduledFunctions,
  usageCost,
  aiCeiling,
  formVerification,
  website,
];

export function detectorFor(check: Check): Detector {
  const found = DETECTORS.find((detector) => detector.check === check);
  if (!found) throw new Error(`No detector for ${check}`);
  return found;
}

