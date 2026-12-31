/**
 * What a company had already spent on AI in the month the ceiling began, added up from the records kept before it. Until
 * this has run, nothing paid starts for that company; it runs by itself in front of the first call (paid.ts), a page at a
 * time, and an admin can run it for everyone beforehand (convex/aiBudget.ts `prepare`).
 *
 * A call whose cost was never known can't be counted, and is never taken as free: the month is held for staff instead.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { agentOfUsage } from "../economics/costs";
import { raise } from "./ledger";
import { dayOf, monthBounds, stageOf, effectiveLimit, exposureOf } from "./policy";

const PAGE = 500;
/** Where AI cost was written down before this ledger. Image and video generations that never reported back are the last. */
const SOURCES = ["aiUsage", "supportAssistantStats", "publicResearchRuns", "mediaJobs"] as const;

/** Every workspace that counts towards one company. */
export async function workspacesOf(ctx: QueryCtx | MutationCtx, rootId: Id<"companies">): Promise<Id<"companies">[]> {
  const others = await ctx.db
    .query("companies")
    .withIndex("by_budget_root", (q) => q.eq("budgetRootId", rootId))
    .take(200);
  return [rootId, ...others.map((row) => row._id).filter((id) => id !== rootId)];
}

/** Named as providers in the usage record, and billed by nobody: Selestial's own video renderer, and prepared answers. */
const FREE: ReadonlySet<string> = new Set(["worker", "mock"]);
/** Rows of one record read in one go. More than this and the record is counted a page at a time instead. */
const AT_ONCE = 200;
type Read = { cursor: string | null } | "at_once";
type Page = { rows: { agent: string; provider: string; at: number; micros: number | null }[]; cursor: string | null };

async function page(ctx: MutationCtx, source: (typeof SOURCES)[number], companyId: Id<"companies">, from: number, until: number, how: Read): Promise<Page | null> {
  // A mutation may page through one record only, so a small month is read with plain limits instead.
  const get = async <Row,>(query: { take: (n: number) => Promise<Row[]>; paginate: (options: { cursor: string | null; numItems: number }) => Promise<{ page: Row[]; isDone: boolean; continueCursor: string }> }) => {
    if (how !== "at_once") return query.paginate({ cursor: how.cursor, numItems: PAGE });
    const rows = await query.take(AT_ONCE + 1);
    return { page: rows, isDone: rows.length <= AT_ONCE, continueCursor: "" };
  };
  if (source === "aiUsage") {
    const read = await get(ctx.db.query("aiUsage").withIndex("by_company_at", (q) => q.eq("companyId", companyId).gte("at", from).lt("at", until)));
    return {
      rows: read.page.map((row) => ({ agent: agentOfUsage(row), provider: row.provider, at: row.at, micros: row.reconciledMicros ?? row.estimatedMicros ?? (row.outcome === "error" || FREE.has(row.provider) ? 0 : null) })),
      cursor: read.isDone ? null : read.continueCursor,
    };
  }
  if (source === "supportAssistantStats") {
    const rows = await ctx.db
      .query("supportAssistantStats")
      .withIndex("by_company_day", (q) => q.eq("companyId", companyId).gte("day", dayOf(from)).lte("day", dayOf(until)))
      .take(40);
    return { rows: rows.map((row) => ({ agent: "support", provider: "anthropic", at: Math.max(from, Date.parse(`${row.day}T00:00:00Z`)), micros: row.micros })), cursor: null };
  }
  if (source === "publicResearchRuns") {
    const read = await get(ctx.db.query("publicResearchRuns").withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", from).lt("createdAt", until)));
    // A look that failed after it was sent may still have been billed, and says no cost.
    return { rows: read.page.filter((row) => row.attempts > 0 && !row.underCeiling).map((row) => ({ agent: row.agent, provider: "xai", at: row.createdAt, micros: row.providerCostMicros ?? null })), cursor: read.isDone ? null : read.continueCursor };
  }
  const read = await get(ctx.db.query("mediaJobs").withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", from).lt("createdAt", until)));
  // One first taken up under the ceiling asks for its own room, so it isn't earlier work: counting it would hold the very
  // month it is asking for. Finished ones are in aiUsage. One still running, or whose outcome is uncertain, may bill an amount nobody has written down.
  return { rows: read.page.filter((row) => row.provider !== "worker" && !row.underCeiling && (row.state === "running" || row.state === "cancel_requested")).map((row) => ({ agent: "studio", provider: row.provider, at: row.createdAt, micros: row.ceilingMicros ?? null })), cursor: read.isDone ? null : read.continueCursor };
}

/** A month with these earlier calls in it, and how many of them nobody knows the cost of. */
function added(period: Doc<"aiBudgetPeriods">, rows: Page["rows"]) {
  const next = { byAgent: { ...period.byAgent }, byProvider: { ...period.byProvider }, byDay: { ...period.byDay } };
  let total = 0;
  let unknown = 0;
  for (const row of rows) {
    if (row.micros === null) {
      unknown += 1;
      continue;
    }
    const micros = Math.max(0, Math.ceil(row.micros));
    if (micros === 0) continue;
    total += micros;
    for (const [map, key] of [[next.byAgent, row.agent], [next.byProvider, row.provider], [next.byDay, dayOf(row.at)]] as const) map[key] = (map[key] ?? 0) + micros;
  }
  return { next, total, unknown };
}

/** Counts a whole small month in the step that opens it, so most companies never wait. Leaves a bigger one to the pages. */
export async function countAtOnce(ctx: MutationCtx, period: Doc<"aiBudgetPeriods">, now: number): Promise<Doc<"aiBudgetPeriods">> {
  if (!period.counting || !period.companyId) return period;
  const { from } = monthBounds(period.month);
  const companies = await workspacesOf(ctx, period.companyId);
  if (companies.length > 5) return period;
  const rows: Page["rows"] = [];
  for (const companyId of companies) {
    for (const source of SOURCES) {
      const read = await page(ctx, source, companyId, from, period.counting.until, "at_once");
      if (!read || read.cursor !== null) return period;
      rows.push(...read.rows);
    }
  }
  const { next, total, unknown } = added(period, rows);
  await ctx.db.patch(period._id, { ...next, settledMicros: period.settledMicros + total, broughtMicros: period.broughtMicros + total, counting: { ...period.counting, unknown } });
  await finish(ctx, (await ctx.db.get(period._id))!, now);
  return (await ctx.db.get(period._id))!;
}

/** Adds up one page. Returns whether the month is still being counted. */
export async function countBefore(ctx: MutationCtx, periodId: Id<"aiBudgetPeriods">, now: number): Promise<"counting" | "open" | "held"> {
  const period = await ctx.db.get(periodId);
  if (!period || period.state !== "counting" || !period.counting || !period.companyId) return period?.state ?? "held";
  const { from } = monthBounds(period.month);
  const companies = await workspacesOf(ctx, period.companyId);
  const at = period.counting.source;
  const companyId = companies[Math.floor(at / SOURCES.length)];
  if (companyId === undefined) return finish(ctx, period, now);

  const read = (await page(ctx, SOURCES[at % SOURCES.length]!, companyId, from, period.counting.until, { cursor: period.counting.cursor }))!;
  const { next, total, unknown } = added(period, read.rows);
  const counting = { ...period.counting, source: read.cursor === null ? at + 1 : at, cursor: read.cursor, unknown: period.counting.unknown + unknown };
  await ctx.db.patch(period._id, { ...next, settledMicros: period.settledMicros + total, broughtMicros: period.broughtMicros + total, counting, updatedAt: now });
  return "counting";
}

async function finish(ctx: MutationCtx, period: Doc<"aiBudgetPeriods">, now: number): Promise<"open" | "held"> {
  const unknown = period.counting?.unknown ?? 0;
  const state = unknown > 0 ? ("held" as const) : ("open" as const);
  await ctx.db.patch(period._id, { state, counting: undefined, stage: Math.max(period.stage, stageOf(exposureOf(period), effectiveLimit([]))), updatedAt: now });
  if (unknown > 0) {
    await raise(
      ctx,
      {
        kind: "uncertain_start",
        owner: period.owner,
        companyId: period.companyId,
        month: period.month,
        condition: "start",
        severity: "urgent",
        title: "Earlier AI work this month has no known cost",
        detail: `${unknown} earlier ${unknown === 1 ? "call has" : "calls have"} no cost on record, so this company's AI work is held until someone says what to count.`,
        next: "Look the calls up in the provider's own usage report, then enter what they cost on this company in Platform Economics.",
      },
      now,
    );
  }
  return state;
}

/**
 * Compares this month's older cost record (aiUsage, since the ceiling began) with the ledger. The ledger should hold at
 * least as much, because it counts every send. If aiUsage holds more, something reached a provider without being allowed
 * here: the difference is counted against the company and staff are told.
 */
export async function compareMonth(ctx: MutationCtx, period: Doc<"aiBudgetPeriods">, usageMicros: number, now: number): Promise<number> {
  const mine = period.settledMicros - period.broughtMicros + period.openMicros + period.unresolvedMicros + period.adjustmentMicros;
  const gap = Math.ceil(usageMicros) - mine;
  // Two ways of rounding the same calls differ by less than this.
  const missing = gap > 50_000 + Math.ceil(mine / 100) ? gap : 0;
  await ctx.db.patch(period._id, { comparedAt: now, ...(missing ? { adjustmentMicros: period.adjustmentMicros + missing } : {}), updatedAt: now });
  if (missing) {
    await raise(
      ctx,
      {
        kind: "ledger_mismatch",
        owner: period.owner,
        ...(period.companyId ? { companyId: period.companyId } : {}),
        month: period.month,
        condition: "usage",
        severity: "urgent",
        title: "AI work was paid for outside the ceiling",
        detail: `The usage record holds ${missing} millionths of a dollar more than the ledger allowed. It has been counted against this company.`,
        next: "Find the calls with no matching send in the ledger, and put the code that made them through convex/lib/aiBudget/paid.ts.",
        amountMicros: missing,
      },
      now,
    );
  }
  return missing;
}
