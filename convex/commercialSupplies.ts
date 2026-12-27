/**
 * Supplies and equipment at commercial sites and in the storeroom (docs/commercial/05-expand.md). For Expand, not released.
 *
 * Anyone in the office can record what happened: a delivery, a use, a transfer, a count. Owners and Managers decide what is
 * kept where. What a unit costs, and which purchase a delivery was, are the Owner's: money is Finance's. Nothing here orders,
 * pays for or records an expense.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { commercialVerdict } from "./lib/commercial/access";
import { equipmentStatusValidator } from "./lib/commercial/schema";
import { amount, applyMove, expenseProblem, isLow, KEY, moveByKey, openRestock, round, stockAt, followLow, wanted, type Stock } from "./lib/commercial/supplies";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, isOwner, type Role } from "./lib/roles";
import { optionalText, text } from "./lib/text";

const { companyQuery, companyMutation, managerMutation, ownerMutation, ownerQuery } = entitledBuilders({ feature: "commercial_supplies" });

type Ctx = QueryCtx | MutationCtx;
type In<C> = C & { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members">; role: Role };
const place = v.union(v.id("properties"), v.null());
const suppliedBy = v.union(v.literal("company"), v.literal("client"));
export const EQUIPMENT_WORDS = { working: "Working", needs_repair: "Needs repair", out_of_service: "Out of service", retired: "Retired" } as const;
const MOVE_WORDS = { receive: "Delivered", use: "Used", move_out: "Sent on", move_in: "Moved in", count: "Counted" } as const;

const placeName = (property: Doc<"properties"> | null) => (property ? (property.label ?? property.address.line1) : "Storeroom");
const siteOf = async (ctx: In<Ctx>, id: Id<"properties"> | null) => (id ? owned(ctx, id) : null);

const itemRow = (item: Doc<"supplyItems">, role: Role) => ({ id: item._id, name: item.name, unit: item.unit, supplier: item.supplier ?? null, archived: item.archived, ...(isOwner(role) ? { unitCostCents: item.unitCostCents ?? null } : {}) });

async function stockRow(ctx: Ctx, stock: Stock, item: Doc<"supplyItems">) {
  const low = isLow(stock);
  const open = low ? await openRestock(ctx, stock) : null;
  return { id: stock._id, itemId: item._id, name: item.name, unit: item.unit, supplier: item.supplier ?? null, suppliedBy: stock.suppliedBy, onHand: stock.onHand, reorderAt: stock.reorderAt ?? null, reorderTo: stock.reorderTo ?? null, low, wanted: low ? wanted(stock) : null, restock: open ? { id: open._id, number: open.number, state: open.state } : null };
}

/** Everything kept: the list of supplies, where each is, and what is low. */
export const overview = companyQuery({
  supervisor: true,
  args: {},
  handler: async (ctx) => {
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_supplies");
    if (!verdict.ok) return { allowed: false as const, unreleased: verdict.unreleased, why: verdict.words };
    const items = await ctx.db
      .query("supplyItems")
      .withIndex("by_company_name", (q) => q.eq("companyId", ctx.companyId))
      .take(500);
    const byId = new Map(items.map((item) => [item._id, item]));
    const stocks = await ctx.db
      .query("siteSupplies")
      .withIndex("by_place", (q) => q.eq("companyId", ctx.companyId))
      .take(2_000);
    const places = new Map<string, { propertyId: Id<"properties"> | null; customerId: Id<"customers"> | null; name: string; client: string | null; tracked: number; low: number }>();
    places.set("storeroom", { propertyId: null, customerId: null, name: "Storeroom", client: null, tracked: 0, low: 0 });
    const low = [];
    for (const stock of stocks) {
      const item = byId.get(stock.itemId);
      if (!item || item.archived) continue;
      const key = stock.propertyId ?? "storeroom";
      let row = places.get(key);
      if (!row) {
        const property = await ctx.db.get(stock.propertyId!);
        if (!property) continue;
        row = { propertyId: property._id, customerId: property.customerId, name: placeName(property), client: (await ctx.db.get(property.customerId))?.name ?? null, tracked: 0, low: 0 };
        places.set(key, row);
      }
      row.tracked += 1;
      if (!isLow(stock)) continue;
      row.low += 1;
      low.push({ ...(await stockRow(ctx, stock, item)), propertyId: stock.propertyId ?? null, customerId: row.customerId, place: row.name });
    }
    return { allowed: true as const, canManage: isManager(ctx.role), owner: isOwner(ctx.role), items: items.map((item) => itemRow(item, ctx.role)), places: [...places.values()], low, more: stocks.length === 2_000 };
  },
});

/** One site, or the storeroom: what is there, its equipment and the last changes. */
export const forPlace = companyQuery({
  supervisor: true,
  args: { propertyId: place },
  handler: async (ctx, args) => {
    const property = await siteOf(ctx, args.propertyId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_supplies");
    if (!verdict.ok) return { allowed: false as const, unreleased: verdict.unreleased, why: verdict.words };
    const placeId = property?._id;
    const stocks = await ctx.db
      .query("siteSupplies")
      .withIndex("by_place", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", placeId))
      .take(300);
    const rows = [];
    for (const stock of stocks) {
      const item = await ctx.db.get(stock.itemId);
      if (item && !item.archived) rows.push(await stockRow(ctx, stock, item));
    }
    const names = new Map<string, string>();
    const nameOf = async (id: Id<"members">) => {
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "Someone");
      return names.get(id)!;
    };
    const moves = [];
    for (const move of await ctx.db
      .query("supplyMoves")
      .withIndex("by_property_day", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", placeId))
      .order("desc")
      .take(25)) {
      const item = await ctx.db.get(move.itemId);
      moves.push({
        id: move._id,
        what: MOVE_WORDS[move.kind],
        kind: move.kind,
        item: item?.name ?? "A supply",
        unit: item?.unit ?? "",
        quantity: move.quantity,
        after: move.after,
        note: move.note ?? null,
        by: await nameOf(move.by),
        at: move.at,
        // Whether Finance has the purchase is the Owner's to know and to say.
        ...(isOwner(ctx.role) && move.kind === "receive" && move.unitCostCents !== 0 ? { purchase: move.expenseId ? ("matched" as const) : ("unmatched" as const) } : {}),
      });
    }
    const equipment = (
      await ctx.db
        .query("siteEquipment")
        .withIndex("by_place", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", placeId))
        .take(200)
    ).map((row) => ({ id: row._id, name: row.name, identifier: row.identifier ?? null, suppliedBy: row.suppliedBy, status: row.status, statusWords: EQUIPMENT_WORDS[row.status], last: row.history.at(-1) ?? null, revision: row.revision }));
    return { allowed: true as const, canManage: isManager(ctx.role), owner: isOwner(ctx.role), name: placeName(property), rows: rows.sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name)), moves, equipment };
  },
});

export const saveItem = managerMutation({
  fullPlan: true,
  args: { itemId: v.optional(v.id("supplyItems")), name: v.string(), unit: v.string(), supplier: v.optional(v.string()), archived: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const existing = args.itemId ? await owned(ctx, args.itemId) : null;
    const name = text(args.name, "The supply's name", 80);
    const nameKey = name.toLowerCase().replace(/\s+/g, " ");
    const same = await ctx.db
      .query("supplyItems")
      .withIndex("by_company_name", (q) => q.eq("companyId", ctx.companyId).eq("nameKey", nameKey))
      .first();
    // Adding the same supply twice finds the first, so a retry or a second person makes no copy.
    if (same && same._id !== existing?._id) {
      if (existing) throw userError(`${same.name} is already on the list.`);
      if (same.archived) await ctx.db.patch(same._id, { archived: false, updatedAt: Date.now() });
      return same._id;
    }
    const now = Date.now();
    const fields = { name, nameKey, unit: text(args.unit, "The unit", 30), supplier: optionalText(args.supplier, "The supplier", 120), updatedAt: now };
    if (existing) {
      await ctx.db.patch(existing._id, { ...fields, archived: args.archived ?? existing.archived });
      return existing._id;
    }
    const id = await ctx.db.insert("supplyItems", { companyId: ctx.companyId, ...fields, archived: false, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "supply.added", actor: byMember(ctx), subject: { table: "supplyItems", id }, data: {} });
    return id;
  },
});

/** What one unit costs from now on. Moves already made keep the cost they were made with. */
export const setCost = ownerMutation({
  fullPlan: true,
  args: { itemId: v.id("supplyItems"), unitCostCents: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const item = await owned(ctx, args.itemId);
    if (args.unitCostCents !== null && (!Number.isSafeInteger(args.unitCostCents) || args.unitCostCents < 0 || args.unitCostCents > 10_000_000)) throw userError("Enter the cost of one unit in dollars and cents.");
    await ctx.db.patch(item._id, { unitCostCents: args.unitCostCents ?? undefined, updatedAt: Date.now() });
    return null;
  },
});

/** Decides what is kept at a place, who supplies it and when it counts as low. */
export const track = managerMutation({
  fullPlan: true,
  args: { propertyId: place, itemId: v.id("supplyItems"), suppliedBy, reorderAt: v.union(v.number(), v.null()), reorderTo: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const property = await siteOf(ctx, args.propertyId);
    const item = await owned(ctx, args.itemId);
    if (item.archived) throw userError(`${item.name} is no longer on the list. Bring it back first.`);
    if (!property && args.suppliedBy === "client") throw userError("The storeroom is the company's own. Choose a site for what a client supplies.");
    if (args.reorderAt !== null) amount(args.reorderAt, "The low mark", 0);
    if (args.reorderTo !== null) {
      amount(args.reorderTo, "The amount to have after a restock");
      if (args.reorderAt === null || args.reorderTo <= args.reorderAt) throw userError("The amount after a restock must be above the low mark.");
    }
    const now = Date.now();
    const existing = await stockAt(ctx, ctx.companyId, property?._id, item._id);
    const fields = { suppliedBy: args.suppliedBy, reorderAt: args.reorderAt ?? undefined, reorderTo: args.reorderTo ?? undefined, updatedAt: now };
    if (existing) await ctx.db.patch(existing._id, fields);
    const id = existing?._id ?? (await ctx.db.insert("siteSupplies", { companyId: ctx.companyId, ...(property ? { propertyId: property._id } : {}), itemId: item._id, onHand: 0, ...fields }));
    // A place just added has nothing counted yet, so it isn't called low until someone says what is there.
    const stock = (await ctx.db.get(id))!;
    const counted = await ctx.db.query("supplyMoves").withIndex("by_stock", (q) => q.eq("stockId", id)).first();
    if (counted) await followLow(ctx, stock, byMember(ctx));
    return id;
  },
});

const checkKey = (key: string) => {
  if (!KEY.test(key)) throw userError("Reload the page and try again.");
};

/** A delivery, a use, or a count of what is really there. */
export const record = companyMutation({
  supervisor: true,
  fullPlan: true,
  args: { stockId: v.id("siteSupplies"), kind: v.union(v.literal("receive"), v.literal("use"), v.literal("count")), quantity: v.number(), note: v.optional(v.string()), key: v.string() },
  handler: async (ctx, args) => {
    checkKey(args.key);
    const stock = await owned(ctx, args.stockId);
    const seen = await moveByKey(ctx, ctx.companyId, args.key);
    if (seen) return { onHand: seen.after, repeated: true };
    const quantity = amount(args.quantity, args.kind === "count" ? "The count" : "The quantity", args.kind === "count" ? 0 : 0.01);
    const change = args.kind === "receive" ? quantity : args.kind === "use" ? -quantity : round(quantity - stock.onHand);
    const after = await applyMove(ctx, ctx.company, stock, { kind: args.kind, quantity: change, note: optionalText(args.note, "The note", 200), key: args.key, by: ctx.member._id });
    return { onHand: after.onHand, repeated: false };
  },
});

/** Moves stock between places: one leaves, the other arrives, and nothing is bought. */
export const transfer = companyMutation({
  supervisor: true,
  fullPlan: true,
  args: { stockId: v.id("siteSupplies"), to: place, quantity: v.number(), note: v.optional(v.string()), key: v.string() },
  handler: async (ctx, args) => {
    checkKey(args.key);
    const from = await owned(ctx, args.stockId);
    const to = await siteOf(ctx, args.to);
    if (await moveByKey(ctx, ctx.companyId, `${args.key}:out`)) return { repeated: true };
    if (from.propertyId === to?._id) throw userError("Choose a different place to move it to.");
    if (from.suppliedBy === "client") throw userError("The client supplies this one for its own site, so it stays there.");
    const quantity = amount(args.quantity, "The quantity");
    const note = optionalText(args.note, "The note", 200);
    let target = await stockAt(ctx, ctx.companyId, to?._id, from.itemId);
    if (target?.suppliedBy === "client") throw userError(`At ${placeName(to)}, the client supplies this. Change who supplies it there first.`);
    if (!target) target = (await ctx.db.get(await ctx.db.insert("siteSupplies", { companyId: ctx.companyId, ...(to ? { propertyId: to._id } : {}), itemId: from.itemId, suppliedBy: "company", onHand: 0, updatedAt: Date.now() })))!;
    await applyMove(ctx, ctx.company, from, { kind: "move_out", quantity: -quantity, note, key: `${args.key}:out`, by: ctx.member._id });
    await applyMove(ctx, ctx.company, target, { kind: "move_in", quantity, note, key: `${args.key}:in`, by: ctx.member._id });
    return { repeated: false };
  },
});

/** Recorded purchases that could be the one behind a delivery. Finance's, so the Owner's. */
export const purchasesFor = ownerQuery({
  args: { moveId: v.id("supplyMoves") },
  handler: async (ctx, args) => {
    const move = await owned(ctx, args.moveId);
    const rows = await ctx.db
      .query("expenses")
      .withIndex("by_company_status_spent", (q) => q.eq("companyId", ctx.companyId).eq("status", "recorded"))
      .order("desc")
      .take(200);
    const out = [];
    for (const row of rows) {
      if (out.length >= 30) break;
      if (!(await expenseProblem(ctx, row, move.propertyId))) out.push({ id: row._id, vendor: row.vendor ?? "Unnamed vendor", spentOn: row.spentOn ?? null, amountCents: row.amountCents ?? null });
    }
    return out;
  },
});

/** Says which purchase a delivery was, so a site's costs are known to be complete. It changes no amount. */
export const matchPurchase = ownerMutation({
  fullPlan: true,
  args: { moveId: v.id("supplyMoves"), expenseId: v.union(v.id("expenses"), v.null()) },
  handler: async (ctx, args) => {
    const move = await owned(ctx, args.moveId);
    if (move.kind !== "receive") throw userError("Only a delivery has a purchase.");
    if (args.expenseId) {
      const problem = await expenseProblem(ctx, await owned(ctx, args.expenseId), move.propertyId);
      if (problem) throw userError(problem);
    }
    await ctx.db.patch(move._id, { expenseId: args.expenseId ?? undefined });
    return null;
  },
});

export const saveEquipment = managerMutation({
  fullPlan: true,
  args: { equipmentId: v.optional(v.id("siteEquipment")), revision: v.optional(v.number()), propertyId: place, name: v.string(), identifier: v.optional(v.string()), suppliedBy, status: equipmentStatusValidator, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const property = await siteOf(ctx, args.propertyId);
    const existing = args.equipmentId ? await owned(ctx, args.equipmentId) : null;
    if (existing && existing.revision !== args.revision) throw userError("Someone else changed this after you opened it. Reload and make your change again.");
    const now = Date.now();
    const note = optionalText(args.note, "The note", 300);
    const moved = existing && existing.propertyId !== property?._id;
    const said = [...(!existing ? ["Added"] : []), ...(moved ? [`Moved to ${placeName(property)}`] : []), ...(!existing || existing.status !== args.status ? [EQUIPMENT_WORDS[args.status]] : [])].join(". ");
    const words = [said, note].filter(Boolean).join(": ");
    const fields = { propertyId: property?._id, name: text(args.name, "The equipment's name", 100), identifier: optionalText(args.identifier, "The serial number", 80), suppliedBy: args.suppliedBy, status: args.status, updatedAt: now };
    const entry = words ? [{ at: now, by: ctx.member._id, text: words }] : [];
    if (existing) {
      await ctx.db.patch(existing._id, { ...fields, history: [...existing.history, ...entry].slice(-50), revision: existing.revision + 1 });
      return existing._id;
    }
    return ctx.db.insert("siteEquipment", { companyId: ctx.companyId, ...fields, history: entry, revision: 1, createdAt: now });
  },
});
