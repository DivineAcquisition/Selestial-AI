/**
 * Contract records for the cross-agent handoffs that already have their own specialized workflow. The workflow keeps
 * doing the work exactly as before, with its own records, tasks and permission levels; this module writes the same
 * typed contract `openHandoff` writes (agentHandoffs), so every handoff can be read one way: who handed what to
 * whom, about which records, by when, who holds it now, and the evidence it ended on.
 *
 *   Workflow (existing)                                  Contract
 *   Quality finds a customer-facing issue                quality → retention   (lib/retention/quality.ts: Quality's
 *                                                        customer contact goes through Retention's recovery case)
 *   Care hands a client's request to Dispatch            customer-care → dispatch   (a Care "hand_off" step)
 *   Retention hands a customer's request for another     retention → sales     (lib/retention/actions.ts openHandoff,
 *     service (renewal, recurring plan) to Sales                               held for a person in Sales's queue)
 *   A person accepts a hire; Recruiter hands the         recruiter → dispatch  (lib/recruiter/handoff.ts: a person
 *     new worker to workforce onboarding                                       records each requirement)
 *
 * A contract written here opens no task and starts no run: that would be a second copy of work the workflow already
 * holds. It names no actions (`capabilities` is empty), because the workflow's own permission checks apply. Opening
 * is idempotent on the dedup key; closing records the evidence and changes only a contract still open.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Agent } from "../lib/statuses";

const NO_BUDGET = { maxSteps: 0, maxCostMicros: 0, timeoutMs: 0 } as const;
type Ref = { table: string; id: string };

export type Mirrored = {
  companyId: Id<"companies">;
  from: Agent;
  to: Agent;
  kind: string;
  objective: string;
  context: Record<string, string | number | boolean | null>;
  expectedOutput: string;
  verification: string;
  dedupKey: string;
  specialized: Ref;
  related: Ref[];
  /** "agent" when the receiving agent carries it out; "owner" when a person in its queue must. */
  holder: "agent" | "owner";
  taskId?: Id<"tasks">;
  deadlineAt?: number;
};

async function byDedup(ctx: MutationCtx, companyId: Id<"companies">, dedupKey: string): Promise<Doc<"agentHandoffs"> | null> {
  return ctx.db
    .query("agentHandoffs")
    .withIndex("by_company_dedup", (q) => q.eq("companyId", companyId).eq("dedupKey", dedupKey.slice(0, 300)))
    .order("desc")
    .first();
}

/** Writes the contract for an existing handoff, once per dedup key. */
export async function recordContract(ctx: MutationCtx, input: Mirrored): Promise<Id<"agentHandoffs">> {
  const existing = await byDedup(ctx, input.companyId, input.dedupKey);
  if (existing) return existing._id;
  const now = Date.now();
  return ctx.db.insert("agentHandoffs", {
    companyId: input.companyId,
    from: input.from,
    to: input.to,
    kind: input.kind,
    objective: input.objective.slice(0, 1000),
    context: input.context,
    capabilities: [],
    expectedOutput: input.expectedOutput.slice(0, 500),
    verification: input.verification.slice(0, 500),
    budget: { ...NO_BUDGET },
    depth: 0,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    dedupKey: input.dedupKey.slice(0, 300),
    status: input.holder === "agent" ? "accepted" : "open",
    specialized: input.specialized,
    related: input.related.slice(0, 10),
    evidenceAsOf: now,
    ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
    holder: input.holder,
    createdAt: now,
  });
}

/** Closes the contract for an existing handoff with the evidence it ended on. Nothing open under the key: nothing. */
export async function closeContract(ctx: MutationCtx, companyId: Id<"companies">, dedupKey: string, status: "done" | "failed" | "cancelled", words: string, evidence: { kind: string; ref?: Ref }): Promise<boolean> {
  const row = await byDedup(ctx, companyId, dedupKey);
  if (!row || (row.status !== "open" && row.status !== "accepted")) return false;
  await ctx.db.patch(row._id, { status, outcome: words.slice(0, 500), closedAt: Date.now(), closingEvidence: { kind: evidence.kind, words: words.slice(0, 300), ...(evidence.ref ? { ref: evidence.ref } : {}) } });
  return true;
}

// ── From events (lib/events.ts) ─────────────────────────────────────────────────────────────────────────────

export const CONTRACT_EVENTS: ReadonlySet<string> = new Set([
  "onboarding.handed_off",
  "onboarding.completed",
  "care_step.done",
  "care_request.resolved",
  "care_request.closed_no_action",
  "retention_case.opened",
  "retention_case.closed",
]);

type ContractEvent = { companyId: Id<"companies">; type: string; subject: Ref; data?: Record<string, unknown> };

/** Records or closes the contract an event in an existing workflow stands for. Reads only the records it names. */
export async function trackContract(ctx: MutationCtx, event: ContractEvent): Promise<void> {
  const { companyId, type, subject } = event;

  if (type === "onboarding.handed_off") {
    const handoff = await ctx.db.get(subject.id as Id<"onboardingHandoffs">);
    if (!handoff || handoff.companyId !== companyId) return;
    const applicant = await ctx.db.get(handoff.applicantId);
    await recordContract(ctx, {
      companyId,
      from: "recruiter",
      to: "dispatch",
      kind: "worker_onboarding",
      objective: `Onboard ${applicant?.name ?? "the new worker"} after a person accepted the hire.`,
      context: { requirements: handoff.requirements.length, outstanding: handoff.requirements.filter((r) => r.status === "outstanding").length },
      expectedOutput: "Every onboarding requirement recorded as done by a person, and readiness approved before any work is offered.",
      verification: "The onboarding handoff is complete. Dispatch offers work only once a person marks the cleaner ready.",
      dedupKey: `onboarding:${handoff._id}`,
      specialized: { table: "onboardingHandoffs", id: handoff._id },
      related: [{ table: "applications", id: handoff.applicationId }, { table: "cleaners", id: handoff.cleanerId }],
      holder: "owner",
      ...(handoff.taskId ? { taskId: handoff.taskId } : {}),
    });
    return;
  }
  if (type === "onboarding.completed") {
    await closeContract(ctx, companyId, `onboarding:${subject.id}`, "done", "Every onboarding requirement was recorded as done by a person.", { kind: "onboarding_completed", ref: subject });
    return;
  }

  if (type === "care_step.done") {
    const step = await ctx.db.get(subject.id as Id<"careSteps">);
    if (!step || step.companyId !== companyId || step.kind !== "hand_off" || step.payload.handoffTo !== "dispatch") return;
    const request = await ctx.db.get(step.requestId);
    if (!request) return;
    await recordContract(ctx, {
      companyId,
      from: "customer-care",
      to: "dispatch",
      kind: "care_scheduling",
      objective: step.summary,
      context: { category: request.category },
      expectedOutput: "The scheduling question settled by Dispatch or a person, recorded on the task.",
      verification: "The client's Care request is resolved, or a person closes it.",
      dedupKey: `care:${request._id}:dispatch`,
      specialized: { table: "careSteps", id: step._id },
      related: [{ table: "careRequests", id: request._id }, { table: "customers", id: request.customerId }],
      holder: "owner",
      ...(step.payload.taskId ? { taskId: step.payload.taskId } : {}),
    });
    return;
  }
  if (type === "care_request.resolved" || type === "care_request.closed_no_action") {
    const resolved = type === "care_request.resolved";
    await closeContract(ctx, companyId, `care:${subject.id}:dispatch`, resolved ? "done" : "cancelled", resolved ? "The client's request is resolved." : "The request was closed without action.", { kind: resolved ? "request_resolved" : "closed_no_action", ref: subject });
    return;
  }

  if (type === "retention_case.opened") {
    if (event.data?.origin !== "inspection") return;
    const row = await ctx.db.get(subject.id as Id<"retentionCases">);
    if (!row || row.companyId !== companyId) return;
    await recordContract(ctx, {
      companyId,
      from: "quality",
      to: "retention",
      kind: "service_issue",
      objective: "A Quality inspection found something the customer should hear about. Retention owns the conversation and any correction.",
      context: { caseKind: row.kind },
      expectedOutput: "The customer contacted through Retention's own steps, and the correction or decision recorded on the case.",
      verification: "The Retention case closes with its outcome; Quality verifies a correction visit itself.",
      dedupKey: `retention_case:${row._id}:quality`,
      specialized: { table: "retentionCases", id: row._id },
      related: [{ table: "customers", id: row.customerId }, ...(row.jobId ? [{ table: "jobs", id: row.jobId as string }] : [])],
      holder: "agent",
    });
    return;
  }
  if (type === "retention_case.closed") {
    const code = typeof event.data?.outcome === "string" ? event.data.outcome : "closed";
    await closeContract(ctx, companyId, `retention_case:${subject.id}:quality`, "done", `The Retention case closed: ${code.replace(/_/g, " ")}.`, { kind: `case_${code}`, ref: subject });
  }
}
