/**
 * Turning evidence already in Selestial's records into Impact work (registry.ts), and writing it to the ledger
 * exactly once. The mapping functions are pure, so what counts is tested without a database; the writer keeps
 * impactWork and impactDaily in step and never counts a business task twice.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { AGENT_WORDS, REGISTRY_VERSION, taskById, taskForExecution, taskForMessage, type TaskDefinition } from "./registry";

export type WorkItem = {
  taskType: string;
  agent: string;
  businessKey: string;
  quantity: number;
  completedAt: number;
  source: { table: string; id: string };
  what: string;
  subject?: { kind: string; label: string };
  path?: string;
};

export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** What a delivered message was, in the Owner's words. */
const PURPOSE_WORDS: Record<string, string> = {
  application_invitation: "Application invitation",
  application_follow_up: "Applicant follow-up",
  information_request: "Request for missing details",
  applicant_reply: "Reply to an applicant",
  urgent_outreach: "Urgent applicant outreach",
  hiring_offer: "Job offer",
  application_decline: "Decline to an applicant",
  onboarding_reminder: "Onboarding reminder",
  interview_invitation: "Interview invitation",
  interview_confirmation: "Interview confirmation",
  interview_reminder: "Interview reminder",
  offer: "Visit offer to a cleaner",
  backup_offer: "Backup offer to a cleaner",
  assignment_confirmed: "Visit confirmation to a cleaner",
  reminder: "Visit reminder",
  before_photos: "Before-photos request",
  after_photos: "After-photos request",
  checklist_link: "Checklist link",
  check_in_nudge: "Check-in reminder",
  reconfirm: "Reconfirmation request",
  departure_check: "On-the-way question",
  offer_withdrawn: "Offer withdrawn notice",
  assignment_ended: "Assignment ended notice",
  availability_check: "Availability check",
  idle_check_in: "Check-in with an idle cleaner",
  sales_reply: "Reply to an inquiry",
  sales_quote: "Quote",
  sales_follow_up: "Sales follow-up",
  proposal_sent: "Proposal",
  missed_call_reply: "Missed-call text back",
  booking_confirmation: "Booking confirmation",
  booking_request_received: "Booking request received",
  booking_confirmed: "Booking confirmed notice",
  booking_request: "Booking request",
  booking_recovery: "Booking recovery message",
  booking_code: "Code to use credit",
  signature_request: "Agreement signature request",
  assessment_link: "Assessment link",
  customer_message: "Message to a customer",
  visit_notice: "Visit notice to a customer",
  conversation_reply: "Reply to a customer",
};

export function messageWords(purpose: string): string {
  return `${PURPOSE_WORDS[purpose] ?? "Message"} delivered`;
}

function messagePath(row: Doc<"messages">, task: TaskDefinition): string {
  if (task.agent === "recruiter" && row.applicationId) return `/app/agents/recruiter/applicants?open=${row.applicationId}`;
  if (task.agent === "customer-care") return "/app/agents/customer-care/requests";
  if (task.agent === "quality") return "/app/agents/quality/reviews";
  if (task.agent === "retention") return "/app/agents/retention/needs-attention";
  if (task.agent === "dispatch") return "/app/agents/dispatch/live-jobs";
  if (row.customerId) return `/app/clients/${row.customerId}`;
  return AGENT_WORDS[task.agent].page;
}

/** A delivered message an agent sent, or null: not delivered, a person's message, or no agent's work. */
export function fromMessage(row: Doc<"messages">): { task: TaskDefinition; item: WorkItem | null } | null {
  const task = taskForMessage(row);
  if (!task) return null;
  const delivered = row.status === "delivered" && row.deliveredAt !== undefined;
  return {
    task,
    item: delivered
      ? { taskType: task.id, agent: task.agent, businessKey: `message:${row._id}`, quantity: 1, completedAt: row.deliveredAt!, source: { table: "messages", id: row._id }, what: messageWords(row.purpose), subject: row.about ? { kind: row.about.table, label: row.about.label } : undefined, path: messagePath(row, task) }
      : null,
  };
}

/** When an execution actually finished: its "completed" step, never when it was opened. */
export function completedAtOf(row: Doc<"aiExecutions">): number {
  return row.history?.find((step) => step.kind === "completed")?.at ?? row.updatedAt;
}

/** A completed AI execution that the registry counts, or null. Failed, canceled, pending and unbilled-for-no-work are left out. */
export function fromExecution(row: Doc<"aiExecutions">, env: string | null): { task: TaskDefinition; item: WorkItem | null } | null {
  const task = taskForExecution(row.task);
  if (!task) return null;
  if (env !== null && row.env !== env) return null;
  const done = row.state === "completed" && (row.completedUnits ?? 0) > 0;
  const quantity = task.agent === "studio" ? (row.completedUnits ?? 0) : 1;
  return {
    task,
    item: done
      ? { taskType: task.id, agent: task.agent, businessKey: `exec:${row.key}`, quantity, completedAt: completedAtOf(row), source: { table: "aiExecutions", id: row._id }, what: singular(task), subject: row.link ? { kind: "work", label: row.link.label } : undefined, path: row.link?.path ?? AGENT_WORDS[task.agent].page }
      : null,
  };
}

/** "Hiring emails read and sorted" → "Hiring email read and sorted": for one row in the activity list. */
const SINGULAR: Record<string, string> = {
  "recruiter.hiring_email_read": "Hiring email read and sorted",
  "recruiter.reply_draft": "Applicant reply draft prepared",
  "dispatch.reply_read": "Cleaner reply read",
  "sales.inquiry_read": "Customer inquiry read",
  "care.message_read": "Customer message read",
  "retention.assessment": "Customer risk review",
  "quality.review": "Visit evidence reviewed",
  "chat.answer": "Chat answer",
  "studio.image": "Image created",
  "studio.video": "Video created",
  "services.research": "Market research brief",
  "dispatch.visit_staffed": "Visit staffed",
  "dispatch.visit_report": "Visit report collected",
  "sales.booking_confirmed": "Booking confirmed",
  "recruiter.interview_scheduled": "Interview scheduled",
};
export function singular(task: TaskDefinition): string {
  return SINGULAR[task.id] ?? task.label;
}

/** A visit a cleaner accepted through their link or by text. Office-recorded and imported acceptances are a person's work. */
export function fromAcceptance(row: Doc<"assignments">): WorkItem | null {
  const task = taskById("dispatch.visit_staffed")!;
  const accepted = row.respondedAt !== undefined && (row.status === "accepted" || row.status === "cancelled") && !row.imported && row.answeredVia !== "office";
  if (!accepted) return null;
  return { taskType: task.id, agent: task.agent, businessKey: `job:${row.jobId}`, quantity: 1, completedAt: row.respondedAt!, source: { table: "assignments", id: row._id }, what: singular(task), path: "/app/agents/dispatch/live-jobs" };
}

/** A crew's report from their link. */
export function fromReport(row: Doc<"assignments">): WorkItem | null {
  const task = taskById("dispatch.visit_report")!;
  if (!row.completion || row.imported) return null;
  return { taskType: task.id, agent: task.agent, businessKey: `job:${row.jobId}`, quantity: 1, completedAt: row.completion.submittedAt, source: { table: "assignments", id: row._id }, what: singular(task), path: "/app/agents/dispatch/live-jobs" };
}

/** A booking that confirmed itself when its requirements were met. One a person confirmed is their work. */
export function fromBooking(row: Doc<"bookings">): WorkItem | null {
  const task = taskById("sales.booking_confirmed")!;
  if (row.confirmedAt === undefined || row.confirmedBy !== "system") return null;
  return { taskType: task.id, agent: task.agent, businessKey: `booking:${row._id}`, quantity: 1, completedAt: row.confirmedAt, source: { table: "bookings", id: row._id }, what: singular(task), path: `/app/clients/${row.customerId}` };
}

/** An interview the applicant booked through their link. One a member booked is their work. */
export function fromEvent(row: Doc<"events">): WorkItem | null {
  if (row.type !== "interview.confirmed" || row.actor.kind === "member") return null;
  const task = taskById("recruiter.interview_scheduled")!;
  const applicationId = typeof row.data === "object" && row.data && "applicationId" in row.data ? String((row.data as Record<string, unknown>).applicationId) : null;
  return { taskType: task.id, agent: task.agent, businessKey: `interview:${row.subjectId}`, quantity: 1, completedAt: row.at, source: { table: "events", id: row._id }, what: singular(task), path: applicationId ? `/app/agents/recruiter/applicants?open=${applicationId}` : "/app/agents/recruiter/interviews" };
}

// ── The ledger ────────────────────────────────────────────────────────────────────────────────────────

async function bump(ctx: MutationCtx, companyId: Id<"companies">, day: string, taskType: string, delta: number, now: number) {
  if (delta === 0) return;
  const row = await ctx.db
    .query("impactDaily")
    .withIndex("by_company_day", (q) => q.eq("companyId", companyId).eq("day", day))
    .unique();
  if (row) {
    const counts = { ...row.counts, [taskType]: Math.max(0, (row.counts[taskType] ?? 0) + delta) };
    if (counts[taskType] === 0) delete counts[taskType];
    await ctx.db.patch(row._id, { counts, updatedAt: now });
  } else if (delta > 0) {
    await ctx.db.insert("impactDaily", { companyId, day, counts: { [taskType]: delta }, updatedAt: now });
  }
}

async function existing(ctx: MutationCtx, companyId: Id<"companies">, taskType: string, businessKey: string) {
  return ctx.db
    .query("impactWork")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("taskType", taskType).eq("businessKey", businessKey))
    .unique();
}

/**
 * Records one business task, once. Asked again for the same task (a retried delivery, a second acceptance on the
 * same visit), it keeps the earliest completion and the counts don't change. Returns whether anything changed.
 */
export async function recordWork(ctx: MutationCtx, companyId: Id<"companies">, item: WorkItem, now: number): Promise<boolean> {
  const row = await existing(ctx, companyId, item.taskType, item.businessKey);
  const day = dayOf(item.completedAt);
  if (!row) {
    await ctx.db.insert("impactWork", { companyId, registryVersion: REGISTRY_VERSION, ...item, day, createdAt: now, updatedAt: now });
    await bump(ctx, companyId, day, item.taskType, item.quantity, now);
    return true;
  }
  const restored = row.voidedAt !== undefined;
  const completedAt = restored ? item.completedAt : Math.min(row.completedAt, item.completedAt);
  const quantity = item.quantity;
  if (!restored && completedAt === row.completedAt && quantity === row.quantity) return false;
  if (!restored) await bump(ctx, companyId, row.day, row.taskType, -row.quantity, now);
  const nextDay = dayOf(completedAt);
  await ctx.db.patch(row._id, { completedAt, day: nextDay, quantity, voidedAt: undefined, updatedAt: now });
  await bump(ctx, companyId, nextDay, row.taskType, quantity, now);
  return true;
}

/** The evidence was withdrawn: the task stops counting. Kept, marked, so the correction is visible. */
export async function voidWork(ctx: MutationCtx, companyId: Id<"companies">, taskType: string, businessKey: string, now: number): Promise<boolean> {
  const row = await existing(ctx, companyId, taskType, businessKey);
  if (!row || row.voidedAt !== undefined) return false;
  await ctx.db.patch(row._id, { voidedAt: now, updatedAt: now });
  await bump(ctx, companyId, row.day, row.taskType, -row.quantity, now);
  return true;
}
