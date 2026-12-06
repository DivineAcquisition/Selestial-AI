/**
 * Staff-only Account Economics math (convex/economics.ts). Pure, so what counts is tested without a database.
 *
 * One accounting basis for every margin here, the cash month: money collected from the company in a UTC
 * calendar month (paid invoices less refunds), against provider costs incurred in that month. Provider costs
 * are kept in three kinds, never blended without saying so:
 *  - actual: the provider's own reported cost (aiUsage.reconciledMicros, messagingCharges.providerCost);
 *  - estimated: Selestial's published rates times the usage the provider reported (aiUsage.estimatedMicros);
 *  - missing: usage with no cost Selestial can state. Counted, never priced at zero.
 * Shared platform costs are allocated by a written method (economicsAllocations) and kept apart from direct costs.
 */
import { UNITS_PER_CENT } from "../messagingBilling/money";

export const MONTH_RE = /^\d{4}-\d{2}$/;

export function monthRange(month: string): { from: number; to: number } {
  const [y, m] = month.split("-").map(Number);
  return { from: Date.UTC(y, m - 1, 1), to: Date.UTC(y, m, 1) };
}

export const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);

export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return monthOf(Date.UTC(y, m - 2, 1));
}

export const microsToCents = (micros: number) => micros / 10_000;
export const unitsToCents = (units: number) => units / UNITS_PER_CENT;

export type CostBucket = { calls: number; actualMicros: number; estimatedMicros: number; missingCalls: number; failedCalls: number };
export const emptyBucket = (): CostBucket => ({ calls: 0, actualMicros: 0, estimatedMicros: 0, missingCalls: 0, failedCalls: 0 });

export type UsageRow = { feature: string; provider: string; model: string; agent?: string; task?: string; env?: string; estimatedMicros: number | null; reconciledMicros?: number; outcome: string };

/** Which agent a usage row belongs to: its own tag, or what its feature is for. */
export function agentOfUsage(row: Pick<UsageRow, "agent" | "feature">): string {
  if (row.agent) return row.agent;
  if (row.feature === "chat" || row.feature === "embed" || row.feature === "document_search" || row.feature === "photo_review" || row.feature === "video_review") return "chat";
  if (row.feature === "image_generate" || row.feature === "image_edit" || row.feature === "video_generate") return "studio";
  if (row.feature === "recruiter_mail") return "recruiter";
  if (row.feature === "receipt_read") return "finance";
  if (row.feature === "setup_read") return "setup";
  if (row.feature === "knowledge_read") return "knowledge";
  return "other";
}

function add(bucket: CostBucket, row: UsageRow) {
  bucket.calls += 1;
  if (row.outcome !== "ok") bucket.failedCalls += 1;
  if (row.reconciledMicros !== undefined) bucket.actualMicros += row.reconciledMicros;
  else if (row.estimatedMicros !== null) bucket.estimatedMicros += row.estimatedMicros;
  // A failed call with no usage reported cost nothing the provider says it charged; it is counted, not priced.
  else if (row.outcome === "ok") bucket.missingCalls += 1;
}

export type AiSummary = { total: CostBucket; byAgent: Record<string, CostBucket>; byProvider: Record<string, CostBucket>; byTask: Record<string, CostBucket>; agentMetered: number };

/** AI provider costs for one company and month. Rows tagged with the other billing environment are left out. */
export function summarizeAi(rows: readonly UsageRow[], env: string): AiSummary {
  const out: AiSummary = { total: emptyBucket(), byAgent: {}, byProvider: {}, byTask: {}, agentMetered: 0 };
  for (const row of rows) {
    if (row.env !== undefined && row.env !== env) continue;
    add(out.total, row);
    add((out.byAgent[agentOfUsage(row)] ??= emptyBucket()), row);
    add((out.byProvider[row.provider] ??= emptyBucket()), row);
    add((out.byTask[row.task ?? row.feature] ??= emptyBucket()), row);
    if (row.feature === "agent_work" || row.agent) out.agentMetered += 1;
  }
  return out;
}

export type ChargeRow = { env: string; kind: string; channel?: string; state: string; providerCost?: number; capturedAt?: number; createdAt: number; agent?: string };
export type MessagingSummary = { captured: number; providerUnits: number; missing: number; byChannel: Record<string, { captured: number; providerUnits: number; missing: number }> };

/** What Selestial's messaging providers charged for one company's captured messages. A charge without a reported cost is missing. */
export function summarizeMessaging(rows: readonly ChargeRow[], env: string, from: number, to: number): MessagingSummary {
  const out: MessagingSummary = { captured: 0, providerUnits: 0, missing: 0, byChannel: {} };
  for (const row of rows) {
    if (row.env !== env || row.state !== "captured" || row.kind === "refund" || row.kind === "adjustment") continue;
    const at = row.capturedAt ?? row.createdAt;
    if (at < from || at >= to) continue;
    const channel = row.channel ?? row.kind;
    const bucket = (out.byChannel[channel] ??= { captured: 0, providerUnits: 0, missing: 0 });
    out.captured += 1;
    bucket.captured += 1;
    if (row.providerCost === undefined) {
      out.missing += 1;
      bucket.missing += 1;
    } else {
      out.providerUnits += row.providerCost;
      bucket.providerUnits += row.providerCost;
    }
  }
  return out;
}

export type AllocationRule = { id: string; category: string; monthlyCents: number; method: "equal_per_active_company" | "by_ai_cost_share" | "by_message_share"; effectiveFrom: number; effectiveTo?: number };
export type CompanyShare = { companyId: string; active: boolean; aiCents: number; messagingCents: number };
export type AllocationLine = { category: string; method: AllocationRule["method"]; cents: number };

/**
 * Spreads each shared cost over the companies for the part of the month it was in force. Returns per company
 * the lines that make up its share. A method with nothing to share by (no AI cost anywhere) allocates nothing,
 * and says so through `unallocated`.
 */
export function allocate(rules: readonly AllocationRule[], companies: readonly CompanyShare[], from: number, to: number): { byCompany: Map<string, AllocationLine[]>; unallocated: { category: string; cents: number; why: string }[] } {
  const byCompany = new Map<string, AllocationLine[]>();
  const unallocated: { category: string; cents: number; why: string }[] = [];
  const active = companies.filter((row) => row.active);
  for (const rule of rules) {
    const start = Math.max(from, rule.effectiveFrom);
    const end = Math.min(to, rule.effectiveTo ?? Number.POSITIVE_INFINITY);
    if (end <= start) continue;
    const cents = (rule.monthlyCents * (end - start)) / (to - from);
    const weights = active.map((row) => ({ id: row.companyId, w: rule.method === "equal_per_active_company" ? 1 : rule.method === "by_ai_cost_share" ? row.aiCents : row.messagingCents }));
    const total = weights.reduce((sum, row) => sum + row.w, 0);
    if (total <= 0) {
      unallocated.push({ category: rule.category, cents, why: rule.method === "equal_per_active_company" ? "No active company this month." : "Nothing to share it by this month." });
      continue;
    }
    for (const row of weights) {
      if (row.w <= 0) continue;
      const lines = byCompany.get(row.id) ?? [];
      lines.push({ category: rule.category, method: rule.method, cents: (cents * row.w) / total });
      byCompany.set(row.id, lines);
    }
  }
  return { byCompany, unallocated };
}

export type Margin = { revenueCents: number | null; directCostCents: number; directMarginCents: number | null; allocatedCents: number; marginAfterAllocationsCents: number | null; incomplete: string[] };

/** Contribution margins on the cash-month basis. Unknown revenue leaves both margins unknown; missing costs mark them incomplete. */
export function margins(input: { revenueCents: number | null; ai: CostBucket; messaging: MessagingSummary; allocated: number; revenueGaps: string[] }): Margin {
  const directCostCents = microsToCents(input.ai.actualMicros + input.ai.estimatedMicros) + unitsToCents(input.messaging.providerUnits);
  const incomplete = [...input.revenueGaps];
  if (input.ai.missingCalls) incomplete.push(`${input.ai.missingCalls} AI ${input.ai.missingCalls === 1 ? "call has" : "calls have"} no known cost`);
  if (input.messaging.missing) incomplete.push(`${input.messaging.missing} ${input.messaging.missing === 1 ? "message has" : "messages have"} no provider cost yet`);
  const direct = input.revenueCents === null ? null : input.revenueCents - directCostCents;
  return { revenueCents: input.revenueCents, directCostCents, directMarginCents: direct, allocatedCents: input.allocated, marginAfterAllocationsCents: direct === null ? null : direct - input.allocated, incomplete };
}
