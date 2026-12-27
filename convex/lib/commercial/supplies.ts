/**
 * What is kept at a site or in the storeroom. `onHand` is the sum of its moves and is changed only here.
 *
 * Money is counted once. Buying something is an expense in Finance. Receiving, using, moving and counting it are not: they
 * add no expense. A site is charged for a purchase filed against it, or for what the storeroom sent it, never for both.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import type { Actor } from "../events";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { todayIn } from "../sales/plans";

type Ctx = QueryCtx | MutationCtx;
export type Stock = Doc<"siteSupplies">;
export type Move = Doc<"supplyMoves">;
type Place = Id<"properties"> | undefined;

/** Quantities keep two decimals: half a case, a quarter gallon. */
export const round = (value: number) => Math.round(value * 100) / 100;
export function amount(value: number, what: string, min = 0.01): number {
  if (!Number.isFinite(value) || round(value) !== value || value < min || value > 100_000) throw userError(`${what} must be a number of up to two decimals${min > 0 ? ", above zero" : ""}.`);
  return value;
}

export const KEY = /^[\w-]{8,80}$/;

export const stockAt = (ctx: Ctx, companyId: Id<"companies">, place: Place, itemId: Id<"supplyItems">): Promise<Stock | null> =>
  ctx.db
    .query("siteSupplies")
    .withIndex("by_place", (q) => q.eq("companyId", companyId).eq("propertyId", place).eq("itemId", itemId))
    .unique();

export const moveByKey = (ctx: Ctx, companyId: Id<"companies">, key: string): Promise<Move | null> =>
  ctx.db
    .query("supplyMoves")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .first();

export const isLow = (stock: Pick<Stock, "onHand" | "reorderAt">) => stock.reorderAt !== undefined && stock.onHand <= stock.reorderAt;
/** How many to ask for: up to the amount wanted after a restock, or back above the mark when none was set. */
export const wanted = (stock: Pick<Stock, "onHand" | "reorderAt" | "reorderTo">) => round(Math.max(1, (stock.reorderTo ?? (stock.reorderAt ?? 0) + 1) - stock.onHand));

/** Restock work orders still open for a place, so the same shortage is asked for once. */
export async function openRestock(ctx: Ctx, stock: Pick<Stock, "companyId" | "propertyId" | "itemId">): Promise<Doc<"workOrders"> | null> {
  for (const state of ["requested", "approved"] as const) {
    const rows = await ctx.db
      .query("workOrders")
      .withIndex("by_company_state", (q) => q.eq("companyId", stock.companyId).eq("state", state))
      .take(500);
    const found = rows.find((row) => row.kind === "restock" && row.propertyId === stock.propertyId && row.lines.some((line) => line.itemId === stock.itemId && line.received < line.quantity));
    if (found) return found;
  }
  return null;
}

/** One change to one place. The caller has checked the key; the amount on hand never goes below zero. */
export async function applyMove(
  ctx: MutationCtx,
  company: Pick<Doc<"companies">, "_id" | "timezone">,
  stock: Stock,
  move: Pick<Move, "kind" | "quantity" | "key" | "by"> & Partial<Pick<Move, "note" | "expenseId" | "workOrderId">>,
): Promise<Stock> {
  const after = round(stock.onHand + move.quantity);
  if (after < 0) throw userError(`Only ${stock.onHand} ${stock.onHand === 1 ? "is" : "are"} on record there. Count what is there first, then try again.`);
  const item = (await ctx.db.get(stock.itemId))!;
  const now = Date.now();
  await ctx.db.insert("supplyMoves", {
    companyId: company._id,
    stockId: stock._id,
    itemId: stock.itemId,
    ...(stock.propertyId ? { propertyId: stock.propertyId } : {}),
    after,
    // What the client supplies costs the company nothing, whatever the item's own price is.
    ...(stock.suppliedBy === "client" ? { unitCostCents: 0 } : item.unitCostCents !== undefined ? { unitCostCents: item.unitCostCents } : {}),
    day: todayIn(company.timezone),
    at: now,
    ...move,
  });
  await ctx.db.patch(stock._id, { onHand: after, updatedAt: now });
  const fresh = (await ctx.db.get(stock._id))!;
  await followLow(ctx, fresh, { kind: "member", memberId: move.by });
  return fresh;
}

const lowKey = (stock: Pick<Stock, "_id">) => `supply-low:${stock._id}`;

/** One task while a supply is low, however many times it is used, closed when it is back above the mark. It buys nothing. */
export async function followLow(ctx: MutationCtx, stock: Stock, actor: Actor): Promise<void> {
  const live = await liveTaskByKey(ctx, stock.companyId, lowKey(stock));
  if (!isLow(stock)) {
    if (live) await setTaskState(ctx, live, "done", { outcome: `Back to ${stock.onHand} on hand.` }, actor);
    return;
  }
  if (live) return;
  const item = await ctx.db.get(stock.itemId);
  const property = stock.propertyId ? await ctx.db.get(stock.propertyId) : null;
  if (!item || item.archived) return;
  const place = property ? (property.label ?? property.address.line1) : "the storeroom";
  await openTask(ctx, {
    companyId: stock.companyId,
    agent: "dispatch",
    title: `Low on ${item.name} at ${place}`.slice(0, 200),
    nextAction: stock.suppliedBy === "client" ? "The client supplies this one: ask them for more. Selestial orders nothing." : "Ask for a restock from Clients › Supplies, or move some from the storeroom. Selestial orders nothing.",
    dueAt: Date.now() + 2 * 86_400_000,
    completionCondition: `More than ${stock.reorderAt} ${item.unit} on hand there.`,
    ...(property ? { about: { table: "properties" as const, id: property._id } } : {}),
    key: lowKey(stock),
    actor,
  });
}

export type StockCosts = { cents: number; unpriced: number; unmatched: number; moved: boolean };

/**
 * What a site's month is charged for supplies that Finance doesn't already file against it: what the storeroom or another
 * site sent, less what it sent on. A delivery straight to the site is the purchase itself, so it is only checked for one.
 */
export function stockCosts(moves: readonly Pick<Move, "kind" | "quantity" | "unitCostCents" | "expenseId">[]): StockCosts {
  const out: StockCosts = { cents: 0, unpriced: 0, unmatched: 0, moved: false };
  for (const move of moves) {
    if (move.kind === "receive" && move.unitCostCents !== 0 && !move.expenseId) out.unmatched += 1;
    if (move.kind !== "move_in" && move.kind !== "move_out") continue;
    out.moved = true;
    if (move.unitCostCents === undefined) out.unpriced += 1;
    else out.cents += Math.round(move.quantity * move.unitCostCents);
  }
  return out;
}

export async function siteStockCosts(ctx: QueryCtx, companyId: Id<"companies">, propertyId: Id<"properties">, from: string, to: string): Promise<StockCosts> {
  return stockCosts(
    await ctx.db
      .query("supplyMoves")
      .withIndex("by_property_day", (q) => q.eq("companyId", companyId).eq("propertyId", propertyId).gte("day", from).lte("day", to))
      .take(1_000),
  );
}

/** Whether an expense can be the purchase behind a delivery to a place, so its cost lands there exactly once. */
export async function expenseProblem(ctx: Ctx, expense: Doc<"expenses">, place: Place): Promise<string | null> {
  if (expense.status !== "recorded") return "Record that expense in Finance first.";
  const linked = expense.link?.kind === "property" ? expense.link.propertyId : expense.link?.kind === "job" ? (await ctx.db.get(expense.link.jobId))?.propertyId : undefined;
  if (place && linked !== place) return "In Finance, that expense isn't filed against this site, so the site wouldn't be charged for it. File it there first.";
  if (!place && linked) return "In Finance, that expense is filed against a site. A storeroom purchase belongs to overhead: the site is charged when the storeroom sends it something.";
  return null;
}
