/**
 * Help & Support fixes (docs/support/00-architecture.md, Phase 4): a short, explicit list of changes a person
 * can make from Help, from an issue, from the assistant's suggestion or from a request, after seeing a
 * preview of what will happen.
 *
 * Every fix runs through the operation the product already has for it, with that operation's own rules:
 *
 *   check_message       operations.checkMessage      Owner, Manager   staff: communications.send
 *   retry_first_work    activation.retry             Owner            staff: agents.recover
 *   retry_build_item    setup.retryBuildItem         Owner            staff: never
 *   retry_tax_document  onboardingSetup.retryTax…    Owner            staff: never
 *   resume_agent        companies.resumeAgent        Owner            staff: never (only the company resumes)
 *   change_level        permissions.set              Owner            staff: never (it widens what an agent may do)
 *   recheck_issue       operations.recheck           Owner, Manager   staff: agents.recover
 *
 * Nothing here sends, books, charges or approves anything by itself. A text is sent only when the provider
 * confirms the first attempt never reached it, after every sending rule is checked again. A retry never
 * redoes finished work. A level change goes through the same validation as the Permissions page. An issue
 * closes only when its own check finds the problem gone.
 *
 * The preview is read from live records each time, and `fingerprint` names the state it was read from: a fix
 * confirmed against a preview whose state has since changed is refused, so nobody applies something they
 * didn't see.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { blockedByPlan, retryTask } from "../../activation";
import { requeueKind } from "../../configure";
import { checkUnconfirmed } from "../../operations";
import { retryTaxDocumentFor } from "../../onboardingSetup";
import { applyPermission, permissionPreview } from "../../permissions";
import { setupOf } from "../../setup";
import { BLOCKED_STATES } from "../activation/schema";
import type { MemberAccess } from "../builders";
import { applyPolicy, revisionOf } from "../controls/policy";
import { AGENT_PROFILES } from "../departments";
import { byMember, recordEvent } from "../events";
import { detectorFor } from "../operations/detectors";
import { verifyIncident } from "../operations/incidents";
import { incidentReference, ownerCard } from "../operations/owner";
import { reconcilable } from "../operations/reconcile";
import { actionDef, PERSON_ONLY } from "../permissionCatalog";
import { isManager, isOwner } from "../roles";
import type { Capability } from "./catalog";
import { isCode } from "../messaging/codes";
import type { FixKind, FixResult, FixRow, FixTarget } from "./fixSchema";

/** A read for one person in one company. The assistant's tool runner builds one without a sign-in identity. */
export type FixReadCtx = QueryCtx & Omit<MemberAccess, "identity">;
type ReadCtx = FixReadCtx;
type WriteCtx = MutationCtx & MemberAccess;

export const FIX_KINDS: Record<FixKind, { label: string; who: "owner" | "manager"; staff: Capability | null; staffNo?: string }> = {
  check_message: { label: "Check whether a text went", who: "manager", staff: "communications.send" },
  retry_first_work: { label: "Try an agent's first work again", who: "owner", staff: "agents.recover" },
  retry_build_item: { label: "Prepare part of your setup again", who: "owner", staff: null },
  retry_tax_document: { label: "Make a tax document again", who: "owner", staff: null, staffNo: "A worker's tax document is the Owner's to retry." },
  resume_agent: { label: "Resume an agent", who: "owner", staff: null, staffNo: "Only the company resumes an agent. Selestial Support can pause one." },
  change_level: { label: "Change what an agent may do", who: "owner", staff: null, staffNo: "Only the Owner changes what an agent may do." },
  recheck_issue: { label: "Check an issue again", who: "manager", staff: "agents.recover" },
};

const BUILD_LABELS: Record<Extract<FixTarget, { kind: "retry_build_item" }>["item"], string> = {
  services: "Services and pricing",
  booking: "Booking form",
  agreements: "Service agreement",
  standards: "Cleaning standards",
};

/**
 * ready: it can be applied now. nothing: there's nothing to do any more (with why). not_allowed: this person
 * can't make it (with who can). gone: the target isn't there, or isn't this company's: both read the same.
 */
export type FixState = "ready" | "nothing" | "not_allowed" | "gone";

export type FixPreview = {
  kind: FixKind;
  title: string;
  state: FixState;
  /** What applying it does, in one or two sentences. */
  does: string;
  before: FixRow[];
  after: FixRow[];
  /** What stays the same, what is checked again, what to expect. */
  notes: string[];
  /** Why it isn't ready, when it isn't. */
  words: string | null;
  /** Where the same thing is done in the product, to look at it there instead. */
  link: { label: string; href: string } | null;
  /** The state the preview was read from. Applying refuses a different one. */
  fingerprint: string;
  /** Staff must give a reason; the company's own people may. */
  reasonRequired: boolean;
};

const when = (company: Doc<"companies">, at: number) => new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(at));

function masked(to: string | undefined, channel: string): string {
  if (!to) return "";
  if (channel === "email") {
    const [name, domain] = to.split("@");
    return `${name.slice(0, 1)}…@${domain ?? ""}`;
  }
  return `…${to.slice(-4)}`;
}

/** Who may apply this kind, for this caller: null when they may, otherwise why not. */
export function refusalFor(ctx: Pick<MemberAccess, "role" | "support">, kind: FixKind): string | null {
  const def = FIX_KINDS[kind];
  if (ctx.support) {
    if (!def.staff) return def.staffNo ?? "Only the company can make this change.";
    if (!ctx.support.capabilities.has(def.staff)) return "Your staff role can't make this change.";
    return null;
  }
  if (def.who === "owner" && !isOwner(ctx.role)) return "Only the Owner can do this. Ask them, or talk to our team.";
  if (def.who === "manager" && !isManager(ctx.role)) return "An Owner or Manager can do this. Ask them, or talk to our team.";
  return null;
}

function base(ctx: ReadCtx, target: FixTarget): FixPreview {
  return { kind: target.kind, title: FIX_KINDS[target.kind].label, state: "gone", does: "", before: [], after: [], notes: [], words: "That isn't there any more.", link: null, fingerprint: "", reasonRequired: Boolean(ctx.support) };
}

const nothing = (preview: FixPreview, words: string, link: FixPreview["link"] = null): FixPreview => ({ ...preview, state: "nothing", words, link: link ?? preview.link });

/** The preview of one fix, read now, for this caller. Never throws for a missing or foreign target. */
export async function previewFix(ctx: ReadCtx, target: FixTarget, now: number): Promise<FixPreview> {
  const preview = await read(ctx, target, now);
  if (preview.state !== "ready") return preview;
  const refused = refusalFor(ctx, target.kind);
  if (refused) return { ...preview, state: "not_allowed", words: refused };
  if (ctx.support && ctx.support.session.mode !== "manage") return { ...preview, state: "not_allowed", words: "This support session is view only. Switch to Manage to apply it." };
  return preview;
}

async function read(ctx: ReadCtx, target: FixTarget, now: number): Promise<FixPreview> {
  const empty = base(ctx, target);
  switch (target.kind) {
    case "check_message": {
      const message = await ctx.db.get(target.messageId);
      // Notices to members and sign-in codes are never part of support.
      if (!message || message.companyId !== ctx.companyId || isCode(message) || message.purpose === "member_notice") return empty;
      const channel = message.channel ?? "sms";
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: channel === "email" ? "Check whether an email went" : "Check whether a text went",
        does: "Selestial asks the texting provider whether this text reached it. If it did, nothing is sent again. If it never did, it is sent now, only after consent, STOP, quiet hours and your messaging balance are checked again.",
        before: [
          { label: "Status", value: message.status === "unconfirmed" ? "Not confirmed: the send started and never answered" : message.status },
          { label: "To", value: masked(message.to, channel) },
          { label: "Tried", value: when(ctx.company, message.attemptedAt ?? message.queuedAt) },
        ],
        after: [{ label: "Status", value: "Confirmed with the provider, and sent only if it never went" }],
        notes: ["It is never sent twice: every attempt carries the same key, and the provider answers a repeat with its first answer."],
        words: null,
        link: message.jobId ? { label: "Open the visit", href: `/app/schedule?open=job:${message.jobId}` } : null,
        fingerprint: `${message.status}:${message.attempts}:${message.reconcile ? 1 : 0}:${message.reviewedAt ?? 0}`,
      };
      if (message.status !== "unconfirmed" || message.reviewedAt !== undefined) return nothing(preview, "This message isn't waiting on a check any more.");
      if (message.reconcile) return nothing(preview, "It's already being checked with the provider.");
      if (message.provider !== "quo" && !reconcilable(message, now)) return nothing(preview, "It's too late to check this one with the provider: its 24-hour window has passed. Our team can look at it with you.");
      return preview;
    }
    case "retry_first_work": {
      const task = await ctx.db.get(target.taskId);
      if (!task || task.companyId !== ctx.companyId) return empty;
      const activation = await ctx.db.get(task.activationId);
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: `Try "${task.title}" again`,
        does: `Queues this work again through the ${AGENT_PROFILES[task.agent].name} agent. Anything it already finished is kept and never redone.`,
        before: [
          { label: "Agent", value: AGENT_PROFILES[task.agent].name },
          { label: "State", value: task.statusLine || task.state },
          ...(task.blocker?.words ? [{ label: "Why", value: task.blocker.words }] : []),
        ],
        after: [{ label: "State", value: "Queued again: it goes through the same checks as before" }],
        notes: blockedByPlan(task) ? ["It is checked against your plan and today's records first, so it either goes or waits for the one thing it still needs."] : [],
        words: null,
        link: { label: "Review your agents' work", href: "/app/first-work" },
        fingerprint: `${task.state}:${task.updatedAt}`,
      };
      if (!activation || activation.status === "canceled") return nothing(preview, "This work was canceled. Start your agents again from Home.");
      if (task.state !== "failed" && !BLOCKED_STATES.includes(task.state) && !blockedByPlan(task)) {
        return nothing(preview, task.state === "working" || task.state === "queued" ? "It's already going." : "This already finished. Its results are kept.");
      }
      return preview;
    }
    case "retry_build_item": {
      const row = await ctx.db
        .query("configOutputs")
        .withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", target.item))
        .first();
      const setup = await setupOf(ctx, ctx.companyId);
      if (!row || !setup?.build?.configure.includes(target.item)) return empty;
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: `Prepare "${BUILD_LABELS[target.item]}" again`,
        does: "Prepares this part of your setup again. Drafts you edited are kept as you left them.",
        before: [
          { label: "Part", value: BUILD_LABELS[target.item] },
          { label: "State", value: row.state === "failed" ? "Stopped after its retries" : row.state },
          ...(row.lastError ? [{ label: "Why", value: row.lastError.slice(0, 200) }] : []),
        ],
        after: [{ label: "State", value: "Queued to be prepared again" }],
        words: null,
        link: { label: "Open setup", href: "/app/setup" },
        fingerprint: `${row.state}:${row.updatedAt}`,
      };
      if (row.state !== "failed") return nothing(preview, row.state === "done" ? "This part is ready. Nothing needs to run again." : "It's already being prepared, or waiting on something only you can give.");
      return preview;
    }
    case "retry_tax_document": {
      const cleaner = await ctx.db.get(target.cleanerId);
      if (!cleaner || cleaner.companyId !== ctx.companyId) return empty;
      const doc = (await ctx.db.query("taxDocuments").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id)).take(1))[0];
      if (!doc) return empty;
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: `Make ${cleaner.name}'s tax document again`,
        does: "Makes the document again from the answers and certification the worker already gave. Nothing is asked of them again.",
        before: [
          { label: "Worker", value: cleaner.name },
          { label: "State", value: doc.status === "failed" ? "Failed" : doc.status.replace(/_/g, " ") },
          ...(doc.problem ? [{ label: "Why", value: doc.problem.slice(0, 200) }] : []),
        ],
        after: [{ label: "State", value: "Being prepared again" }],
        words: null,
        link: { label: "Open the worker", href: `/app/cleaners/${cleaner._id}` },
        fingerprint: `${doc.status}:${doc.updatedAt}`,
      };
      if (doc.status !== "failed" || !doc.certification) return nothing(preview, "There is nothing to try again.");
      return preview;
    }
    case "resume_agent": {
      const name = AGENT_PROFILES[target.agent].name;
      const paused = ctx.company.pausedAgents.includes(target.agent);
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: `Resume the ${name} agent`,
        does: `The ${name} agent picks its work up again. Everything it does is still checked against its permissions and approvals.`,
        before: [{ label: name, value: "Paused" }],
        after: [{ label: name, value: "Working, within its permissions" }],
        notes: ["Work it planned while paused is checked again before it acts."],
        words: null,
        link: { label: "Open agent controls", href: `/app/settings/agents?agent=${target.agent}` },
        fingerprint: `${revisionOf(ctx.company)}`,
      };
      if (!paused) return nothing(preview, `The ${name} agent isn't paused.`);
      return preview;
    }
    case "change_level": {
      const def = actionDef(target.action);
      if (!def || PERSON_ONLY.some((entry) => entry.key === target.action)) return empty;
      const result = await permissionPreview(ctx, { action: target.action, level: target.level });
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: `${result.action}: ${result.from} → ${result.to}`,
        does: result.enabling ?? `"${result.action}" goes to ${result.to}.`,
        before: [{ label: result.action, value: result.from }],
        after: [
          { label: result.action, value: result.to },
          { label: "Then", value: result.after.words },
        ],
        notes: [...result.conditions, ...result.blocked, result.pending.words, result.drafts].filter((note): note is string => Boolean(note)),
        words: null,
        link: { label: "Open Permissions", href: "/app/settings/agents" },
        fingerprint: `${result.revision}`,
      };
      if (result.from === result.to) return nothing(preview, `It's already ${result.to}.`);
      if (result.refused) return nothing(preview, result.refused);
      return preview;
    }
    case "recheck_issue": {
      const incident = await ctx.db.get(target.incidentId);
      if (!incident || incident.companyId !== ctx.companyId || incident.kind === "provider_outage") return empty;
      const card = ownerCard(incident);
      if (!card) return empty;
      const preview: FixPreview = {
        ...empty,
        state: "ready",
        title: `Check "${card.title}" again`,
        does: "Runs Selestial's check for this issue now. It closes only if its records no longer show the problem; otherwise it stays open and says so.",
        before: [
          { label: "Issue", value: `${card.title} (${incidentReference(incident._id)})` },
          { label: "Since", value: when(ctx.company, incident.firstSeenAt) },
          { label: "Last checked", value: when(ctx.company, incident.lastCheckedAt) },
        ],
        after: [{ label: "Issue", value: "Closed if the problem is gone; open if it is still there" }],
        words: null,
        fingerprint: `${incident.resolvedAt}:${incident.state}`,
      };
      if (incident.resolvedAt > 0) return nothing(preview, "This issue is already fixed.");
      return preview;
    }
  }
}

/** Runs one fix whose preview is ready. Each kind calls the operation the product already has for it. */
export async function runFix(ctx: WriteCtx, target: FixTarget, now: number): Promise<{ result: FixResult; words: string; after: FixRow[] }> {
  switch (target.kind) {
    case "check_message": {
      const message = (await ctx.db.get(target.messageId))!;
      const started = await checkUnconfirmed(ctx, message);
      return started
        ? { result: "started", words: "Checking with the provider now. If it never went, it's sent after every rule is checked again. The result shows on the message.", after: [{ label: "Status", value: "Being checked with the provider" }] }
        : { result: "nothing", words: "It was already being checked.", after: [] };
    }
    case "retry_first_work": {
      await retryTask(ctx, target.taskId, Boolean(ctx.support));
      const task = await ctx.db.get(target.taskId);
      return { result: "started", words: "Queued again. You'll see it move in your agents' work.", after: [{ label: "State", value: task?.statusLine ?? "Queued" }] };
    }
    case "retry_build_item": {
      const queued = await requeueKind(ctx, target.item);
      const setup = await setupOf(ctx, ctx.companyId);
      await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.build_retried", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { item: target.item, priority: setup?.priority ?? "none" } });
      return queued.length
        ? { result: "started", words: `Preparing "${BUILD_LABELS[target.item]}" again. It shows in setup when it's ready.`, after: [{ label: "State", value: "Queued" }] }
        : { result: "nothing", words: "It was already queued.", after: [] };
    }
    case "retry_tax_document": {
      await retryTaxDocumentFor(ctx, target.cleanerId);
      return { result: "started", words: "Being prepared again. It shows on the worker when it's ready.", after: [{ label: "State", value: "Being prepared again" }] };
    }
    case "resume_agent": {
      const name = AGENT_PROFILES[target.agent].name;
      await applyPolicy(ctx, ctx.company, { kind: "resume", summary: `Resumed ${target.agent}`, paused: ctx.company.pausedAgents.filter((agent) => agent !== target.agent), expectedRevision: revisionOf(ctx.company), by: ctx.member._id, actor: byMember(ctx) });
      return { result: "done", words: `The ${name} agent is working again.`, after: [{ label: name, value: "Working, within its permissions" }] };
    }
    case "change_level": {
      const before = await permissionPreview(ctx, { action: target.action, level: target.level });
      await applyPermission(ctx, { action: target.action, level: target.level, expectedRevision: before.revision });
      return { result: "done", words: `"${before.action}" is now ${before.to}.`, after: [{ label: before.action, value: before.to }] };
    }
    case "recheck_issue": {
      const incident = (await ctx.db.get(target.incidentId))!;
      const outcome = await verifyIncident(ctx, detectorFor(incident.check), incident, now);
      return outcome === "resolved"
        ? { result: "done", words: "Checked again: the problem is gone, so the issue is closed.", after: [{ label: "Issue", value: "Closed: its check found the problem gone" }] }
        : { result: "nothing", words: "Checked again: it's still happening. The issue stays open, and its card says what to do next.", after: [{ label: "Issue", value: "Still open" }] };
    }
  }
}

/** One line for the audit trail and the Owner's support summary. Never record content. */
export function describeFix(target: FixTarget): string {
  switch (target.kind) {
    case "check_message":
      return "checked with the provider whether an unconfirmed text went (Help & Support fix)";
    case "retry_first_work":
      return "tried failed first agent work again (Help & Support fix)";
    case "recheck_issue":
      return "checked an issue again (Help & Support fix)";
    default:
      return `applied a Help & Support fix: ${FIX_KINDS[target.kind].label.toLowerCase()}`;
  }
}

const ORDER: FixKind[] = ["check_message", "retry_first_work", "retry_build_item", "retry_tax_document", "resume_agent", "recheck_issue", "change_level"];

/**
 * The fixes that could help this company now, read from its own records: unconfirmed texts, failed first
 * work, failed setup parts and tax documents, paused agents, and open issues to check again. Only those this
 * person could apply, or could ask the Owner to: one that has nothing left to do isn't listed.
 */
export async function availableFixes(ctx: ReadCtx, now: number, limit = 12): Promise<{ target: FixTarget; preview: FixPreview }[]> {
  const targets: FixTarget[] = [];
  const open = await ctx.db
    .query("incidents")
    .withIndex("by_company_resolved", (q) => q.eq("companyId", ctx.companyId).eq("resolvedAt", 0))
    .order("desc")
    .take(30);
  for (const incident of open) {
    if (incident.kind === "message_unconfirmed") {
      for (const ref of incident.related.slice(0, 10)) {
        const id = ref.table === "messages" ? ctx.db.normalizeId("messages", ref.id) : null;
        if (id) targets.push({ kind: "check_message", messageId: id });
      }
    }
    if (incident.kind !== "provider_outage" && ownerCard(incident)) targets.push({ kind: "recheck_issue", incidentId: incident._id });
  }
  const activation = await ctx.db
    .query("activations")
    .withIndex("by_company_started", (q) => q.eq("companyId", ctx.companyId))
    .order("desc")
    .first();
  if (activation && activation.status !== "canceled") {
    const tasks = await ctx.db
      .query("activationTasks")
      .withIndex("by_activation", (q) => q.eq("activationId", activation._id))
      .take(20);
    // Failed work only: a task waiting on information or a connection waits for that, not for a retry.
    for (const task of tasks) if (task.state === "failed") targets.push({ kind: "retry_first_work", taskId: task._id });
  }
  for (const item of ["services", "booking", "agreements", "standards"] as const) {
    const row = await ctx.db
      .query("configOutputs")
      .withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", item))
      .first();
    if (row?.state === "failed") targets.push({ kind: "retry_build_item", item });
  }
  const taxes = await ctx.db
    .query("taxDocuments")
    .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "failed"))
    .take(5);
  for (const doc of taxes) if (doc.certification) targets.push({ kind: "retry_tax_document", cleanerId: doc.cleanerId });
  for (const agent of ctx.company.pausedAgents) targets.push({ kind: "resume_agent", agent });

  const seen = new Set<string>();
  const out: { target: FixTarget; preview: FixPreview }[] = [];
  for (const target of targets.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))) {
    const key = JSON.stringify(target);
    if (seen.has(key)) continue;
    seen.add(key);
    const preview = await previewFix(ctx, target, now);
    if (preview.state === "ready" || preview.state === "not_allowed") out.push({ target, preview });
    if (out.length >= limit) break;
  }
  return out;
}

export type FixId = Id<"supportFixes">;
