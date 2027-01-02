/**
 * Prospector's background work: each piece is a `prospectorRuns` row named by an idempotency key, so a double
 * click, a replayed schedule or a retry finds the first and does nothing (the pattern of lib/quality/runs.ts).
 *
 * A research batch carries the seven steps a person sees (spec.ts PROGRESS): finding businesses, checking service
 * fit, identifying contacts, verifying addresses, preparing outreach, sending and watching for replies. A step is
 * marked running only while it is worked, done with what it did, blocked with the reason and what fixes it, or
 * skipped when it does not apply. There is no percentage and nothing runs ahead of the work.
 *
 * A worker leases a run for a few minutes; a lease that lapses is picked up again by the sweep. A thrown attempt
 * changes nothing (its transaction rolls back) and is retried with backoff a bounded number of times, then failed
 * and shown. A blocked run resumes when what blocked it changes (an inbox connected, a list uploaded, a price approved).
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { ledgerFor, settleAwaiting } from "./credits";
import { PROGRESS, type ProgressKey, type RunKind, type Step } from "./spec";

const MINUTE = 60_000;
export const MAX_ATTEMPTS = 4;
export const LEASE_MS = 3 * MINUTE;
export const BACKOFF_MINUTES = [0, 1, 5, 20, 60];

export type Starter = Doc<"prospectorRuns">["startedBy"];

export const freshSteps = (): Step[] => PROGRESS.map((key) => ({ key, state: "waiting" as const }));
/** One business a person chose (a referred person to write to): nothing to find, check or look up first. */
const chosenSteps = (): Step[] => PROGRESS.map((key) => (key === "find" || key === "fit" || key === "contacts" ? { key, state: "skipped" as const, detail: "One business your team chose" } : { key, state: "waiting" as const }));
/** One business a person asked about: who buys cleaning there, and whether their address is good. Nothing is written or sent. */
const lookupSteps = (): Step[] => PROGRESS.map((key) => (key === "contacts" || key === "verify" ? { key, state: "waiting" as const } : { key, state: "skipped" as const, detail: "One business your team chose" }));
export const zeroCounts = (): Doc<"prospectorRuns">["counts"] => ({ found: 0, suitable: 0, setAside: 0, contacts: 0, verified: 0, prepared: 0, sent: 0 });

export async function runByKey(ctx: MutationCtx, companyId: Id<"companies">, key: string): Promise<Doc<"prospectorRuns"> | null> {
  return ctx.db
    .query("prospectorRuns")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .first();
}

/** Queues one run once. Asked again with the same key, the first is returned and nothing new is queued. */
export async function enqueueRun(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; kind: RunKind; key: string; startedBy: Starter; limit?: number; organizationId?: Id<"prospectorOrganizations">; contactId?: Id<"prospectorContacts">; importId?: Id<"prospectorImports">; messageId?: Id<"prospectorMessages">; delayMs?: number },
): Promise<{ runId: Id<"prospectorRuns">; created: boolean }> {
  const existing = await runByKey(ctx, input.companyId, input.key);
  if (existing) return { runId: existing._id, created: false };
  const now = Date.now();
  const runId = await ctx.db.insert("prospectorRuns", {
    companyId: input.companyId,
    kind: input.kind,
    key: input.key,
    status: "queued",
    steps: input.kind === "first_batch" || input.kind === "research_batch" ? freshSteps() : input.kind === "prepare" ? chosenSteps() : input.kind === "lookup" ? lookupSteps() : [],
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.contactId ? { contactId: input.contactId } : {}),
    ...(input.importId ? { importId: input.importId } : {}),
    ...(input.messageId ? { messageId: input.messageId } : {}),
    // One person a person chose is the run's one contact.
    counts: input.kind === "prepare" && input.contactId ? { ...zeroCounts(), contacts: 1 } : zeroCounts(),
    attempts: 0,
    nextAttemptAt: now + (input.delayMs ?? 0),
    // Said once, here. Only what a person asks for is paid from the proposed credits: work that repeats by itself was authorized at today's prices, so
    // it keeps them until someone agrees to others.
    ...(input.startedBy.kind !== "agent" && ledgerFor(input.companyId) === "wallet" ? { ledger: "wallet" as const } : {}),
    startedBy: input.startedBy,
    queuedAt: now,
  });
  await ctx.scheduler.runAfter(input.delayMs ?? 0, internal.prospectorWork.advance, { runId });
  return { runId, created: true };
}

/** Takes a run for a worker: counts the attempt and sets the lease. Null when it is not this worker's to run. */
export async function leaseRun(ctx: MutationCtx, runId: Id<"prospectorRuns">): Promise<Doc<"prospectorRuns"> | null> {
  const run = await ctx.db.get(runId);
  if (!run) return null;
  const now = Date.now();
  if (run.status === "running" && run.leaseUntil !== undefined && run.leaseUntil > now) return null;
  if (run.status !== "queued" && run.status !== "running" && run.status !== "blocked") return null;
  if (run.nextAttemptAt !== undefined && run.nextAttemptAt > now + 1000) return null;
  await ctx.db.patch(run._id, { status: "running", leaseUntil: now + LEASE_MS, startedAt: run.startedAt ?? now, attempts: run.attempts + 1, blockedReason: undefined });
  return (await ctx.db.get(run._id))!;
}

/** Sets one step's state and words. Steps are only ever moved forward by the work they describe. */
export function withStep(steps: readonly Step[], key: ProgressKey, state: Step["state"], detail?: string): Step[] {
  const now = Date.now();
  return steps.map((step) => (step.key === key ? { key, state, ...(detail ? { detail: detail.slice(0, 160) } : {}), at: now } : step));
}

export function stepOf(run: Pick<Doc<"prospectorRuns">, "steps">, key: ProgressKey): Step | undefined {
  return run.steps.find((step) => step.key === key);
}

export type RunEnd = { status: "done" | "skipped" | "blocked" | "failed" | "cancelled"; result: string; blockedReason?: string; retryInMs?: number };

export async function finishRun(ctx: MutationCtx, runId: Id<"prospectorRuns">, end: RunEnd): Promise<void> {
  const now = Date.now();
  const terminal = end.status !== "blocked";
  // Nothing stays set aside for work that is over: what was found and never checked is given back (credits.ts).
  if (terminal) await settleAwaiting(ctx, runId);
  await ctx.db.patch(runId, {
    status: end.status,
    result: end.result.slice(0, 600),
    blockedReason: end.blockedReason?.slice(0, 400),
    leaseUntil: undefined,
    // A blocked run is looked at again later (or sooner, when what blocked it changes).
    nextAttemptAt: terminal ? undefined : now + (end.retryInMs ?? 60 * MINUTE),
    ...(terminal ? { finishedAt: now } : {}),
    // A blocked run's attempts start over: being blocked is not a failure.
    ...(end.status === "blocked" ? { attempts: 0 } : {}),
  });
}

/** After a thrown attempt the sweep schedules the next one, or fails the run for good. */
export function nextAttemptAfter(attempts: number, now: number): number | null {
  if (attempts >= MAX_ATTEMPTS) return null;
  return now + (BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length - 1)] ?? 60) * MINUTE;
}

/** Wakes this company's blocked runs now: something they were waiting for may have changed. */
export async function wakeBlocked(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const rows = await ctx.db
    .query("prospectorRuns")
    .withIndex("by_company_queued", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(50);
  let woken = 0;
  for (const run of rows) {
    if (run.status !== "blocked") continue;
    await ctx.db.patch(run._id, { nextAttemptAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.prospectorWork.advance, { runId: run._id });
    woken += 1;
  }
  return woken;
}
