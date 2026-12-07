/**
 * Prospector's credits (docs/prospector/01-decisions.md, decision 3).
 *
 * Every paid step (a business researched, an email found, an address verified, an email written or a reply read
 * by AI) is one receipt named by an idempotency key. Opening it does three things in one transaction:
 *
 *  1. opens the shared AI execution (lib/billing/executions.ts) at the rate card's price, which checks the plan,
 *     the Owner's Plan & Usage limits and whether the price is approved at all;
 *  2. checks Prospector's own monthly cap on an exact counter (`prospectorSpend`), counting what is already
 *     reserved, so concurrent work cannot pass a cap only one of them fits in;
 *  3. reserves the credits on that counter and writes the receipt as pending.
 *
 * The worker then holds the credits with Autumn (reserveExecution), does the work, and settles the receipt once:
 * what was completed is charged, the rest is released. A retry finds the receipt by key: a settled one is
 * reused, and a pending one is never called again blindly. Provider cost is recorded beside the credits.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { finishExecution, openExecution } from "../billing/executions";
import type { Task } from "../billing/rateCards";
import { monthOf } from "./settings";
import type { Operation, Provider } from "./spec";

type Ctx = QueryCtx | MutationCtx;

export type Opened =
  | { ok: true; receipt: Doc<"prospectorReceipts">; repeated: boolean }
  | { ok: false; code: "cap" | "billing"; reason: string };

export async function spendRow(ctx: Ctx, companyId: Id<"companies">, month: string): Promise<Doc<"prospectorSpend"> | null> {
  return ctx.db
    .query("prospectorSpend")
    .withIndex("by_company_month", (q) => q.eq("companyId", companyId).eq("month", month))
    .first();
}

export type Spend = { month: string; used: number; reserved: number; cap: number; remaining: number; byTask: Record<string, number> };

export async function spendOf(ctx: Ctx, company: Doc<"companies">, cap: number, now: number): Promise<Spend> {
  const month = monthOf(company, now);
  const row = await spendRow(ctx, company._id, month);
  const used = row?.used ?? 0;
  const reserved = row?.reserved ?? 0;
  return { month, used, reserved, cap, remaining: Math.max(0, cap - used - reserved), byTask: row?.byTask ?? {} };
}

async function adjust(ctx: MutationCtx, companyId: Id<"companies">, month: string, change: { reserved?: number; used?: number; task?: string; costMicros?: number }) {
  const row = await spendRow(ctx, companyId, month);
  const now = Date.now();
  if (!row) {
    await ctx.db.insert("prospectorSpend", {
      companyId,
      month,
      reserved: Math.max(0, change.reserved ?? 0),
      used: Math.max(0, change.used ?? 0),
      byTask: change.task && change.used ? { [change.task]: change.used } : {},
      providerCostMicros: change.costMicros ?? 0,
      updatedAt: now,
    });
    return;
  }
  const byTask = { ...row.byTask };
  if (change.task && change.used) byTask[change.task] = (byTask[change.task] ?? 0) + change.used;
  await ctx.db.patch(row._id, {
    reserved: Math.max(0, row.reserved + (change.reserved ?? 0)),
    used: Math.max(0, row.used + (change.used ?? 0)),
    byTask,
    providerCostMicros: row.providerCostMicros + (change.costMicros ?? 0),
    updatedAt: now,
  });
}

/** Selestial's cost of a provider call that isn't charged to the company (finding businesses), kept for margins. */
export async function recordProviderCost(ctx: MutationCtx, companyId: Id<"companies">, month: string, costMicros: number): Promise<void> {
  if (costMicros > 0) await adjust(ctx, companyId, month, { costMicros });
}

export async function receiptByKey(ctx: Ctx, companyId: Id<"companies">, key: string): Promise<Doc<"prospectorReceipts"> | null> {
  return ctx.db
    .query("prospectorReceipts")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .first();
}

/**
 * Opens one metered step. `units` of `task` are priced on the card in force; a task with no approved price
 * cannot run, and the answer says so in words.
 */
export async function openCharge(
  ctx: MutationCtx,
  input: {
    company: Doc<"companies">;
    cap: number;
    key: string;
    task: Task;
    units: number;
    provider?: Provider;
    funding?: "platform" | "company";
    operation?: Operation;
    runId?: Id<"prospectorRuns">;
    organizationId?: Id<"prospectorOrganizations">;
    contactId?: Id<"prospectorContacts">;
    memberId?: Id<"members">;
  },
): Promise<Opened> {
  const existing = await receiptByKey(ctx, input.company._id, input.key);
  if (existing) return { ok: true, receipt: existing, repeated: true };
  const now = Date.now();
  const month = monthOf(input.company, now);
  const opened = await openExecution(ctx, {
    company: input.company,
    key: `prospector:${input.key}`,
    agent: "prospector",
    task: input.task,
    units: input.units,
    autonomous: input.memberId === undefined,
    ...(input.memberId ? { memberId: input.memberId } : {}),
    link: { label: "Prospector", path: "/app/agents/prospector" },
  });
  if (!opened.ok) return { ok: false, code: "billing", reason: opened.message };
  const spend = await spendRow(ctx, input.company._id, month);
  const committed = (spend?.used ?? 0) + (spend?.reserved ?? 0);
  if (committed + opened.credits > input.cap) {
    await finishExecution(ctx, opened.executionId, { ended: "canceled" });
    return {
      ok: false,
      code: "cap",
      reason: `Prospector has used or set aside ${committed} of its ${input.cap}-credit limit this month, and this needs ${opened.credits}. It waits until next month, or until you raise the limit in Adjust strategy.`,
    };
  }
  await adjust(ctx, input.company._id, month, { reserved: opened.credits });
  const receiptId = await ctx.db.insert("prospectorReceipts", {
    companyId: input.company._id,
    key: input.key,
    task: input.task,
    units: input.units,
    month,
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.funding ? { funding: input.funding } : {}),
    ...(input.operation ? { operation: input.operation } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.contactId ? { contactId: input.contactId } : {}),
    status: "pending",
    reservedCredits: opened.credits,
    credits: 0,
    executionId: opened.executionId,
    at: now,
  });
  return { ok: true, receipt: (await ctx.db.get(receiptId))!, repeated: false };
}

export type Settlement =
  /** The work happened. `completedUnits` are charged; zero means the provider did not charge (nothing found, unknown). */
  | { done: true; completedUnits: number; providerUnits?: number; costMicros?: number; note?: string }
  /** The work did not happen (refused, unavailable, cancelled). Nothing is charged. */
  | { done: false; note?: string };

/** Settles a receipt once. A second call does nothing. */
export async function settleCharge(ctx: MutationCtx, receiptId: Id<"prospectorReceipts">, outcome: Settlement): Promise<Doc<"prospectorReceipts"> | null> {
  const receipt = await ctx.db.get(receiptId);
  if (!receipt || receipt.status !== "pending") return receipt;
  const now = Date.now();
  const completed = outcome.done ? Math.max(0, Math.min(receipt.units, Math.floor(outcome.completedUnits))) : 0;
  const rate = receipt.units > 0 ? receipt.reservedCredits / receipt.units : 0;
  const charged = Math.round(completed * rate);
  if (receipt.executionId) await finishExecution(ctx, receipt.executionId, outcome.done && completed > 0 ? { completedUnits: completed } : { ended: outcome.done ? "canceled" : "failed" });
  await adjust(ctx, receipt.companyId, receipt.month, { reserved: -receipt.reservedCredits, used: charged, task: receipt.task, costMicros: outcome.done ? (outcome.costMicros ?? 0) : 0 });
  await ctx.db.patch(receipt._id, {
    status: outcome.done ? (charged > 0 ? "charged" : "free") : "failed",
    credits: charged,
    ...(outcome.done && outcome.providerUnits !== undefined ? { providerUnits: outcome.providerUnits } : {}),
    ...(outcome.done && outcome.costMicros !== undefined ? { costMicros: outcome.costMicros } : {}),
    ...(outcome.note ? { note: outcome.note.slice(0, 200) } : {}),
    settledAt: now,
  });
  return (await ctx.db.get(receipt._id))!;
}

/**
 * Releases a receipt whose worker vanished (a crash between reserving and settling). Its provider call may have
 * happened, so it is never retried by key: the step is recorded as released and a person can see it.
 */
export async function releaseStale(ctx: MutationCtx, receipt: Doc<"prospectorReceipts">): Promise<void> {
  if (receipt.status !== "pending") return;
  if (receipt.executionId) await finishExecution(ctx, receipt.executionId, { ended: "canceled" });
  await adjust(ctx, receipt.companyId, receipt.month, { reserved: -receipt.reservedCredits });
  await ctx.db.patch(receipt._id, { status: "released", note: "The worker stopped before it finished. Nothing was charged; the step was not repeated.", settledAt: Date.now() });
}
