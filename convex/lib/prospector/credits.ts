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
 * reused, and a pending or released one is never called again blindly. Only a receipt settled as failed (the work
 * did not happen and nothing was charged) is opened again, as a new try. Provider cost is recorded beside the credits.
 *
 * Work asked for while the proposed separate Prospector credits are on for a company (release.ts; off everywhere today) is paid from those
 * instead (`openFromWallet`, wallet/ledger.ts): same receipts, same limit, other prices, and never both. Its run says which at the start, and
 * finding someone and checking their address are one price there, charged when the address is good.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { stableHash } from "../chat/fields";
import { pricing } from "../billing/access";
import { finishExecution, openExecution } from "../billing/executions";
import type { Task } from "../billing/rateCards";
import { eligibility } from "./contacts";
import { isOn } from "./release";
import { monthOf } from "./settings";
import type { Operation, Provider } from "./spec";
import { balanceOf, reserve, settle as settleHold, type Balance } from "./wallet/ledger";
import { POLICY, productFor, throughPrice } from "./wallet/policy";

type Ctx = QueryCtx | MutationCtx;
type Receipt = Doc<"prospectorReceipts">;
/** Which credits pay: the plan's, or Prospector's own. */
export type Ledger = "shared" | "wallet";
export const ledgerFor = (companyId: Id<"companies">): Ledger => (isOn("wallet", companyId) ? "wallet" : "shared");

export type Opened =
  | { ok: true; receipt: Doc<"prospectorReceipts">; repeated: boolean }
  | { ok: false; code: "cap" | "billing"; reason: string };

export async function spendRow(ctx: Ctx, companyId: Id<"companies">, month: string, ledger: Ledger = "shared"): Promise<Doc<"prospectorSpend"> | null> {
  const rows = await ctx.db
    .query("prospectorSpend")
    .withIndex("by_company_month", (q) => q.eq("companyId", companyId).eq("month", month))
    .take(2);
  return rows.find((row) => (row.ledger ?? "shared") === ledger) ?? null;
}

export type Spend = { month: string; used: number; reserved: number; cap: number; remaining: number; byTask: Record<string, number>; /** Prospector's own credits, where they are on. */ wallet: Balance | null };

/** What is left to use now: the Owner's monthly limit, and where Prospector has credits of its own, no more than those. */
export async function spendOf(ctx: Ctx, company: Doc<"companies">, cap: number, now: number): Promise<Spend> {
  const ledger = ledgerFor(company._id);
  const month = monthOf(company, now);
  const row = await spendRow(ctx, company._id, month, ledger);
  const used = row?.used ?? 0;
  const reserved = row?.reserved ?? 0;
  const wallet = ledger === "wallet" ? await balanceOf(ctx, company, now) : null;
  const left = Math.max(0, cap - used - reserved);
  return { month, used, reserved, cap, remaining: wallet ? Math.min(left, wallet.available) : left, byTask: row?.byTask ?? {}, wallet };
}

/** One paid step's price on the credits that would pay for it now. Null: no price is in force, so it can't run. */
export function stepPrice(companyId: Id<"companies">, task: Task): number | null {
  if (ledgerFor(companyId) === "wallet") {
    const product = productFor(task);
    return product ? POLICY.prices[product] : null;
  }
  const price = pricing(task, 1);
  return price.ok ? price.credits : null;
}

/** What one business found through to a verified address is expected to use, on the credits that would pay for it now. */
export function throughToAddress(companyId: Id<"companies">): number | null {
  if (ledgerFor(companyId) === "wallet") return throughPrice();
  const steps = (["prospector_account_research", "prospector_email_lookup", "prospector_email_verification"] as const).map((task) => stepPrice(companyId, task));
  return steps.every((step): step is number => step !== null) ? steps.reduce((sum, step) => sum + step, 0) : null;
}

async function adjust(ctx: MutationCtx, companyId: Id<"companies">, month: string, change: { reserved?: number; used?: number; task?: string; costMicros?: number }, ledger: Ledger = "shared") {
  const row = await spendRow(ctx, companyId, month, ledger);
  const now = Date.now();
  if (!row) {
    await ctx.db.insert("prospectorSpend", {
      companyId,
      month,
      ...(ledger === "wallet" ? { ledger } : {}),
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

/** The shared execution's key for one try at a step. A try after one that did nothing gets a key of its own. */
const executionKey = (key: string, attempt: number) => (attempt > 1 ? `prospector:${key}#${attempt}` : `prospector:${key}`);
const LIVE: ReadonlySet<string> = new Set(["pending", "reserving", "reserved"]);

/**
 * The first try, from `from`, whose execution key is free or still live. A key whose execution ended (failed,
 * cancelled, refused by billing) can't hold credits again, so the try after it uses the next key. Bounded.
 */
async function nextAttempt(ctx: MutationCtx, companyId: Id<"companies">, key: string, from: number): Promise<number> {
  for (let attempt = from; attempt < from + 5; attempt += 1) {
    const execution = await ctx.db
      .query("aiExecutions")
      .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", executionKey(key, attempt)))
      .first();
    if (!execution || (LIVE.has(execution.state) && !execution.block)) return attempt;
  }
  return from + 5;
}

/**
 * Opens one metered step. `units` of `task` are priced on the card in force; a task with no approved price
 * cannot run, and the answer says so in words.
 *
 * A receipt settled as failed did no work and charged nothing (the provider was down, billing refused the hold),
 * so the same step opens it again, as a new try with its own execution. Any other receipt is the step already
 * made, or possibly made: it is answered as repeated and never charged twice.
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
    /** Which credits the work this is a step of was asked for on. A step tried again keeps the ones it began on. */
    ledger?: Ledger;
  },
): Promise<Opened> {
  const existing = await receiptByKey(ctx, input.company._id, input.key);
  if (existing && existing.status !== "failed") return { ok: true, receipt: existing, repeated: true };
  if ((existing ? (existing.ledger ?? "shared") : input.ledger) === "wallet") return openFromWallet(ctx, input, existing);
  const now = Date.now();
  const month = monthOf(input.company, now);
  const spend = await spendRow(ctx, input.company._id, month);
  const committed = (spend?.used ?? 0) + (spend?.reserved ?? 0);
  const capRefusal = (credits: number): Opened => ({
    ok: false,
    code: "cap",
    reason: capWords(committed, input.cap, credits),
  });
  // Prospector's own cap first, at the card's price: a refusal leaves nothing open under this step's key, so the
  // step opens as usual once the Owner raises the limit or the month turns.
  const price = pricing(input.task, input.units);
  if (price.ok && committed + price.credits > input.cap) return capRefusal(price.credits);
  const attempt = await nextAttempt(ctx, input.company._id, input.key, existing ? (existing.attempts ?? 1) + 1 : 1);
  const opened = await openExecution(ctx, {
    company: input.company,
    key: executionKey(input.key, attempt),
    agent: "prospector",
    task: input.task,
    units: input.units,
    autonomous: input.memberId === undefined,
    ...(input.memberId ? { memberId: input.memberId } : {}),
    link: { label: "Prospector", path: "/app/agents/prospector" },
  });
  if (!opened.ok) return { ok: false, code: "billing", reason: opened.message };
  // Checked again at the execution's own price (a live execution found by key keeps the price it was opened at).
  if (committed + opened.credits > input.cap) {
    if (!opened.repeated) await finishExecution(ctx, opened.executionId, { ended: "canceled" });
    return capRefusal(opened.credits);
  }
  await adjust(ctx, input.company._id, month, { reserved: opened.credits });
  if (existing) {
    // The earlier try did nothing and charged nothing: the same receipt is opened again for this try.
    await ctx.db.patch(existing._id, {
      task: input.task,
      units: input.units,
      month,
      ...(input.runId ? { runId: input.runId } : {}),
      status: "pending",
      reservedCredits: opened.credits,
      credits: 0,
      executionId: opened.executionId,
      attempts: attempt,
      note: undefined,
      at: now,
      settledAt: undefined,
    });
    return { ok: true, receipt: (await ctx.db.get(existing._id))!, repeated: false };
  }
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
    ...(attempt > 1 ? { attempts: attempt } : {}),
    at: now,
  });
  return { ok: true, receipt: (await ctx.db.get(receiptId))!, repeated: false };
}

const capWords = (committed: number, cap: number, credits: number) => `Prospector has used or set aside ${committed} of its ${cap}-credit limit this month, and this needs ${credits}. It waits until next month, or until you raise the limit in Prospector's Playbook.`;

/** The receipt of a person found in this run whose price waits for their address to be checked. */
export async function awaitingCheck(ctx: Ctx, runId: Id<"prospectorRuns">, contactId?: Id<"prospectorContacts">): Promise<Receipt[]> {
  const rows = await ctx.db.query("prospectorReceipts").withIndex("by_run", (q) => q.eq("runId", runId)).take(2000);
  return rows.filter((row) => row.status === "pending" && row.awaiting !== undefined && (contactId === undefined || row.awaiting === contactId));
}

/** What one step of a run on Prospector's own credits would set aside now. The check of someone found a moment ago is part of finding them. */
export async function walletStepPrice(ctx: Ctx, runId: Id<"prospectorRuns">, task: Task, contactId?: Id<"prospectorContacts">): Promise<number | null> {
  if (task === "prospector_email_verification" && contactId && (await awaitingCheck(ctx, runId, contactId)).length) return 0;
  const product = productFor(task);
  return product ? POLICY.prices[product] : null;
}

/**
 * The same step paid from Prospector's own credits. The Owner's limit still holds, the credits are set aside in this same transaction, and the
 * plan's are never touched: the shared record of the work is kept at zero of them. The check of an address found a moment ago is part of finding
 * it, so it opens with no price.
 */
async function openFromWallet(ctx: MutationCtx, input: Parameters<typeof openCharge>[1], existing: Receipt | null): Promise<Opened> {
  const { company } = input;
  const now = Date.now();
  const month = monthOf(company, now);
  const whole = input.task === "prospector_email_verification" && input.runId && input.contactId ? ((await awaitingCheck(ctx, input.runId, input.contactId))[0] ?? null) : null;
  const product = productFor(input.task, whole !== null);
  if (!product) return { ok: false, code: "billing", reason: "This has no price in Prospector credits, so it doesn't run." };
  const credits = whole ? 0 : POLICY.prices[product] * input.units;
  const spend = await spendRow(ctx, company._id, month, "wallet");
  const committed = (spend?.used ?? 0) + (spend?.reserved ?? 0);
  if (committed + credits > input.cap) return { ok: false, code: "cap", reason: capWords(committed, input.cap, credits) };

  const attempt = whole ? (existing?.attempts ?? 0) + 1 : await nextAttempt(ctx, company._id, input.key, existing ? (existing.attempts ?? 1) + 1 : 1);
  let paid: { executionId: Id<"aiExecutions">; holdId: Id<"prospectorHolds"> } | null = null;
  if (!whole) {
    const opened = await openExecution(ctx, {
      company,
      key: executionKey(input.key, attempt),
      agent: "prospector",
      task: input.task,
      units: input.units,
      autonomous: input.memberId === undefined,
      ...(input.memberId ? { memberId: input.memberId } : {}),
      link: { label: "Prospector", path: "/app/agents/prospector" },
      wallet: { credits, policyVersion: POLICY.version },
    });
    if (!opened.ok) return { ok: false, code: "billing", reason: opened.message };
    const held = await reserve(ctx, { company, key: executionKey(input.key, attempt), product, scope: stableHash({ task: input.task, run: input.runId ?? null, business: input.organizationId ?? null, person: input.contactId ?? null }), now });
    if (!held.ok || held.hold.state !== "open") {
      if (!opened.repeated) await finishExecution(ctx, opened.executionId, { ended: "canceled" });
      return { ok: false, code: "billing", reason: held.ok ? "This was already settled, so it isn't paid for again." : held.reason };
    }
    paid = { executionId: opened.executionId, holdId: held.hold._id };
    await adjust(ctx, company._id, month, { reserved: credits }, "wallet");
  }
  const row = {
    task: input.task,
    units: input.units,
    month,
    ledger: "wallet" as const,
    product,
    policyVersion: POLICY.version,
    status: "pending" as const,
    reservedCredits: credits,
    credits: 0,
    executionId: paid?.executionId,
    holdId: paid?.holdId,
    partOf: whole?._id,
    ...(attempt > 1 ? { attempts: attempt } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    at: now,
  };
  if (existing) await ctx.db.patch(existing._id, { ...row, note: undefined, awaiting: undefined, settledAt: undefined });
  const receiptId =
    existing?._id ??
    (await ctx.db.insert("prospectorReceipts", {
      companyId: company._id,
      key: input.key,
      ...row,
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.funding ? { funding: input.funding } : {}),
      ...(input.operation ? { operation: input.operation } : {}),
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      ...(input.contactId ? { contactId: input.contactId } : {}),
    }));
  return { ok: true, receipt: (await ctx.db.get(receiptId))!, repeated: false };
}

/** Closes one of Prospector's own holds and its receipt, once: charged whole for a useful result, or given back whole. */
async function closeFromWallet(ctx: MutationCtx, receipt: Receipt, status: "charged" | "free" | "failed" | "released", change: Partial<Receipt>): Promise<void> {
  const now = Date.now();
  const charged = status === "charged" ? receipt.reservedCredits : 0;
  if (receipt.holdId) await settleHold(ctx, receipt.holdId, status === "charged", now, change.note);
  await adjust(ctx, receipt.companyId, receipt.month, { reserved: -receipt.reservedCredits, used: charged, task: receipt.task, costMicros: change.costMicros ?? 0 }, "wallet");
  await ctx.db.patch(receipt._id, { ...change, status, credits: charged, awaiting: undefined, settledAt: now });
}

async function settleFromWallet(ctx: MutationCtx, receipt: Receipt, outcome: Settlement): Promise<Receipt> {
  const useful = outcome.done && outcome.completedUnits > 0;
  const facts = { ...(outcome.done && outcome.providerUnits !== undefined ? { providerUnits: outcome.providerUnits } : {}), ...(outcome.done && outcome.costMicros !== undefined ? { costMicros: outcome.costMicros } : {}), ...(outcome.note ? { note: outcome.note.slice(0, 200) } : {}) };
  if (receipt.executionId) await finishExecution(ctx, receipt.executionId, useful ? { completedUnits: receipt.units } : { ended: outcome.done ? "canceled" : "failed" });
  const person = outcome.done ? (outcome.contactId ?? receipt.contactId) : undefined;
  if (useful && receipt.product === "find_and_verify" && !receipt.partOf && person) {
    // Someone was found. What it costs waits for their address: the credits stay set aside, and the source's own cost is counted now.
    if (facts.costMicros) await adjust(ctx, receipt.companyId, receipt.month, { costMicros: facts.costMicros }, "wallet");
    await ctx.db.patch(receipt._id, { ...facts, awaiting: person, note: "Found someone. Charged only if their address turns out good." });
  } else await closeFromWallet(ctx, receipt, !outcome.done ? "failed" : useful && !receipt.partOf ? "charged" : "free", receipt.partOf && outcome.done ? { ...facts, note: "Part of finding them." } : facts);
  return (await ctx.db.get(receipt._id))!;
}

/**
 * Settles what waited for an address, from what is on record about it now: charged when it may be written to, given back when it may not. Called once
 * the check is saved, and when the work ends with no check made, so nothing is left set aside for work that is over.
 */
export async function settleAwaiting(ctx: MutationCtx, runId: Id<"prospectorRuns">, contactId?: Id<"prospectorContacts">): Promise<void> {
  if ((await ctx.db.get(runId))?.ledger !== "wallet") return;
  for (const receipt of await awaitingCheck(ctx, runId, contactId)) {
    const contact = await ctx.db.get(receipt.awaiting!);
    const verdict = contact ? eligibility(contact, Date.now()) : { ok: false, reason: "The person is gone." };
    // Its cost was counted when they were found.
    await closeFromWallet(ctx, receipt, verdict.ok ? "charged" : "free", { note: verdict.ok ? "Found someone, and their address is verified." : `Not charged: ${verdict.reason}`.slice(0, 200) });
  }
}

export type Settlement =
  /**
   * The work happened. `completedUnits` are charged; zero means the provider did not charge (nothing found, unknown). `contactId` is the person it
   * found, whose address is still to be checked.
   */
  | { done: true; completedUnits: number; providerUnits?: number; costMicros?: number; note?: string; contactId?: Id<"prospectorContacts"> }
  /** The work did not happen (refused, unavailable, cancelled). Nothing is charged. */
  | { done: false; note?: string };

/** Settles a receipt once. A second call does nothing. */
export async function settleCharge(ctx: MutationCtx, receiptId: Id<"prospectorReceipts">, outcome: Settlement): Promise<Doc<"prospectorReceipts"> | null> {
  const receipt = await ctx.db.get(receiptId);
  if (!receipt || receipt.status !== "pending") return receipt;
  if (receipt.ledger === "wallet") return receipt.awaiting ? receipt : settleFromWallet(ctx, receipt, outcome);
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
  if (receipt.ledger === "wallet") return closeFromWallet(ctx, receipt, "released", { note: "The worker stopped before it finished. Nothing was charged; the step was not repeated." });
  await adjust(ctx, receipt.companyId, receipt.month, { reserved: -receipt.reservedCredits });
  await ctx.db.patch(receipt._id, { status: "released", note: "The worker stopped before it finished. Nothing was charged; the step was not repeated.", settledAt: Date.now() });
}
