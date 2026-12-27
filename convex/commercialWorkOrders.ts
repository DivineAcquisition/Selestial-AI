/**
 * Work orders: something a site needs, asked for, approved by an Owner or Manager, done, and closed with its outcome.
 *
 * Anyone in the office can ask. Approving one is a decision to do it, not a purchase: Selestial orders and pays for nothing.
 * A restock is received line by line into the site's own count, and one low supply is one open request.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { commercialVerdict } from "./lib/commercial/access";
import { workOrderKindValidator } from "./lib/commercial/schema";
import { amount, applyMove, KEY, moveByKey, openRestock, round, stockAt } from "./lib/commercial/supplies";
import { countWords } from "./lib/commercial/units";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, runsBuildings } from "./lib/roles";
import { liveTaskByKey, openTask, setTaskState } from "./lib/taskState";
import { optionalText, text } from "./lib/text";

const { companyQuery, companyMutation, managerMutation } = entitledBuilders({ feature: "commercial_supplies" });

type Order = Doc<"workOrders">;
type Ctx = QueryCtx | MutationCtx;
export const KIND_WORDS = { restock: "Restock", repair: "Repair", extra: "Extra service", other: "Other" } as const;
export const STATE_WORDS = { requested: "Waiting for approval", approved: "Approved", done: "Done", declined: "Declined", cancelled: "Cancelled" } as const;
const OPEN = ["requested", "approved"] as const;
const isOpen = (order: Pick<Order, "state">) => order.state === "requested" || order.state === "approved";
const taskKey = (id: Id<"workOrders">) => `work-order:${id}`;

async function view(ctx: Ctx, order: Order) {
  const property = order.propertyId ? await ctx.db.get(order.propertyId) : null;
  const name = async (id: Id<"members"> | undefined) => (id ? ((await ctx.db.get(id))?.name ?? "Someone") : null);
  const lines = [];
  for (const line of order.lines) {
    const item = await ctx.db.get(line.itemId);
    lines.push({ ...line, name: item?.name ?? "A supply", unit: item?.unit ?? "" });
  }
  const history = [];
  for (const row of order.history.slice(-8)) history.push({ at: row.at, text: row.text, by: await name(row.by) });
  return {
    id: order._id,
    number: order.number,
    kind: order.kind,
    kindWords: KIND_WORDS[order.kind],
    title: order.title,
    details: order.details ?? null,
    state: order.state,
    stateWords: STATE_WORDS[order.state],
    propertyId: order.propertyId ?? null,
    customerId: order.customerId ?? null,
    place: property ? (property.label ?? property.address.line1) : "Storeroom",
    lines,
    equipmentId: order.equipmentId ?? null,
    fromClient: order.requestId !== undefined,
    assignee: order.assigneeId ? { id: order.assigneeId, name: (await name(order.assigneeId))! } : null,
    dueAt: order.dueAt ?? null,
    decision: order.decision ? { by: (await name(order.decision.by))!, at: order.decision.at, note: order.decision.note ?? null } : null,
    outcome: order.outcome ?? null,
    askedBy: (await name(order.createdBy))!,
    askedById: order.createdBy,
    createdAt: order.createdAt,
    history,
    revision: order.revision,
  };
}

/** Open work orders first, then the ones closed lately. For one site, or all of them. */
export const list = companyQuery({
  supervisor: true,
  args: { propertyId: v.optional(v.id("properties")) },
  handler: async (ctx, args) => {
    const property = args.propertyId ? await owned(ctx, args.propertyId) : null;
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_supplies");
    if (!verdict.ok) return { allowed: false as const, unreleased: verdict.unreleased, why: verdict.words };
    const found: Order[] = [];
    if (property)
      found.push(
        ...(await ctx.db
          .query("workOrders")
          .withIndex("by_company_property", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", property._id))
          .order("desc")
          .take(60)),
      );
    else
      for (const state of [...OPEN, "done", "declined"] as const)
        found.push(
          ...(await ctx.db
            .query("workOrders")
            .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state))
            .order("desc")
            .take(state === "requested" || state === "approved" ? 100 : 15)),
        );
    const rows = [];
    for (const order of found.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.updatedAt - a.updatedAt).slice(0, 150)) rows.push(await view(ctx, order));
    const members = (
      await ctx.db
        .query("members")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
        .take(200)
    ).filter((member) => member.status === "active");
    return { allowed: true as const, canManage: runsBuildings(ctx.role), /** Can't decide on their own. */ notOwn: ctx.role === "supervisor", me: ctx.member._id, rows, members: members.map((member) => ({ id: member._id, name: member.name })) };
  },
});

async function change(ctx: MutationCtx & { member: Doc<"members"> }, order: Order, patch: Partial<Order>, words: string): Promise<Order> {
  const now = Date.now();
  await ctx.db.patch(order._id, { ...patch, history: [...order.history, { at: now, by: ctx.member._id, text: words }].slice(-60), revision: order.revision + 1, updatedAt: now });
  const fresh = (await ctx.db.get(order._id))!;
  const actor = byMember(ctx);
  const task = await liveTaskByKey(ctx, order.companyId, taskKey(order._id));
  if (!task) return fresh;
  if (!isOpen(fresh)) await setTaskState(ctx, task, fresh.state === "done" ? "done" : "cancelled", { outcome: words.slice(0, 500) }, actor);
  else if (fresh.state === "approved") {
    const who = fresh.assigneeId ? await ctx.db.get(fresh.assigneeId) : null;
    await setTaskState(ctx, task, "open", { nextAction: `${who ? `${who.name}: ` : ""}Do it, then record how it went in Clients › Work orders.`, dueAt: fresh.dueAt ?? task.dueAt }, actor, { sameStatus: true });
  }
  return fresh;
}

const fresh = (order: Order, revision: number) => {
  if (order.revision !== revision) throw userError("Someone else changed this work order after you opened it. Reload to see it, then make your change.");
};

/** Asks for something. A restock already asked for is found, not asked for again. */
export const create = companyMutation({
  supervisor: true,
  fullPlan: true,
  args: {
    propertyId: v.union(v.id("properties"), v.null()),
    kind: workOrderKindValidator,
    title: v.string(),
    details: v.optional(v.string()),
    lines: v.optional(v.array(v.object({ itemId: v.id("supplyItems"), quantity: v.number() }))),
    equipmentId: v.optional(v.id("siteEquipment")),
    requestId: v.optional(v.id("careRequests")),
    key: v.string(),
  },
  handler: async (ctx, args) => {
    if (!KEY.test(args.key)) throw userError("Reload the page and try again.");
    const seen = await ctx.db
      .query("workOrders")
      .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", args.key))
      .first();
    if (seen) return { orderId: seen._id, number: seen.number, repeated: true };
    const property = args.propertyId ? await owned(ctx, args.propertyId) : null;
    const lines: Order["lines"] = [];
    for (const line of args.lines ?? []) {
      const item = await owned(ctx, line.itemId);
      if (lines.some((row) => row.itemId === item._id)) throw userError(`${item.name} is listed twice.`);
      const open = await openRestock(ctx, { companyId: ctx.companyId, propertyId: property?._id, itemId: item._id });
      if (open) return { orderId: open._id, number: open.number, repeated: true };
      lines.push({ itemId: item._id, quantity: amount(line.quantity, `How much ${item.name}`), received: 0 });
    }
    if (args.kind === "restock" && (!lines.length || lines.length > 40)) throw userError("Choose what to restock, up to 40 supplies at a time.");
    if (args.kind !== "restock" && lines.length) throw userError("Only a restock lists supplies.");
    const equipment = args.equipmentId ? await owned(ctx, args.equipmentId) : null;
    if (equipment && equipment.propertyId !== property?._id) throw userError("That equipment is somewhere else.");
    if (args.requestId) {
      const request = await owned(ctx, args.requestId);
      if (property && request.customerId !== property.customerId) throw userError("That request is from another client.");
    }
    const last = await ctx.db
      .query("workOrders")
      .withIndex("by_company_number", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();
    const now = Date.now();
    const title = text(args.title, "What is needed", 160);
    const number = (last?.number ?? 0) + 1;
    const id = await ctx.db.insert("workOrders", {
      companyId: ctx.companyId,
      number,
      ...(property ? { propertyId: property._id, customerId: property.customerId } : {}),
      kind: args.kind,
      title,
      details: optionalText(args.details, "The details", 1_000),
      lines,
      ...(equipment ? { equipmentId: equipment._id } : {}),
      ...(args.requestId ? { requestId: args.requestId } : {}),
      state: "requested",
      key: args.key,
      history: [{ at: now, by: ctx.member._id, text: "Asked for" }],
      revision: 1,
      createdBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await openTask(ctx, {
      companyId: ctx.companyId,
      agent: "dispatch",
      title: `Work order ${number}: ${title}`.slice(0, 200),
      nextAction: "An Owner or Manager approves or declines it in Clients › Work orders. Approving buys nothing.",
      dueAt: now + 2 * 86_400_000,
      completionCondition: "It is done, or a person decided against it.",
      ...(property ? { about: { table: "properties" as const, id: property._id } } : {}),
      key: taskKey(id),
      actor: byMember(ctx),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "work_order.requested", actor: byMember(ctx), subject: { table: "workOrders", id }, data: { kind: args.kind } });
    return { orderId: id, number, repeated: false };
  },
});

export const decide = managerMutation({
  supervisor: true,
  fullPlan: true,
  args: { orderId: v.id("workOrders"), revision: v.number(), approve: v.boolean(), assigneeId: v.union(v.id("members"), v.null()), dueAt: v.union(v.number(), v.null()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const order = await owned(ctx, args.orderId);
    fresh(order, args.revision);
    // Someone who runs a building can't approve what they asked for themselves.
    if (ctx.role === "supervisor" && order.createdBy === ctx.member._id) throw userError("You asked for this one, so an Owner, a Manager or another Supervisor decides.", "not_allowed");
    if (order.state !== "requested") throw userError(`This work order is already ${STATE_WORDS[order.state].toLowerCase()}.`);
    const note = optionalText(args.note, "The note", 500);
    if (!args.approve && !note) throw userError("Say why, so the person who asked knows.");
    const assignee = args.assigneeId ? await owned(ctx, args.assigneeId) : null;
    if (assignee && assignee.status !== "active") throw userError("Choose someone who works here now.");
    if (args.approve && args.dueAt !== null && args.dueAt < Date.now() - 86_400_000) throw userError("Choose a date that hasn't passed.");
    const decision = { by: ctx.member._id, at: Date.now(), ...(note ? { note } : {}) };
    if (!args.approve) await change(ctx, order, { state: "declined", decision }, `Declined: ${note}`);
    else await change(ctx, order, { state: "approved", decision, assigneeId: assignee?._id, dueAt: args.dueAt ?? undefined }, `Approved${assignee ? ` for ${assignee.name}` : ""}${note ? `: ${note}` : ""}`);
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.approve ? "work_order.approved" : "work_order.declined", actor: byMember(ctx), subject: { table: "workOrders", id: order._id }, data: {} });
    return null;
  },
});

/** Puts what arrived on record at the site. A part delivery leaves the rest open; the last one closes the work order. */
export const receive = companyMutation({
  supervisor: true,
  fullPlan: true,
  args: { orderId: v.id("workOrders"), lines: v.array(v.object({ itemId: v.id("supplyItems"), quantity: v.number() })), key: v.string() },
  handler: async (ctx, args) => {
    if (!KEY.test(args.key)) throw userError("Reload the page and try again.");
    const order = await owned(ctx, args.orderId);
    if (args.lines[0] && (await moveByKey(ctx, ctx.companyId, `${args.key}:${args.lines[0].itemId}`))) return { done: order.state === "done", repeated: true };
    if (order.kind !== "restock") throw userError("Only a restock is received.");
    if (order.state !== "approved") throw userError(order.state === "requested" ? "An Owner or Manager approves it first." : `This work order is already ${STATE_WORDS[order.state].toLowerCase()}.`);
    const lines = order.lines.map((line) => ({ ...line }));
    const words: string[] = [];
    if (new Set(args.lines.map((line) => line.itemId)).size !== args.lines.length) throw userError("Enter each supply once.");
    for (const got of args.lines) {
      const line = lines.find((row) => row.itemId === got.itemId);
      if (!line) throw userError("That supply isn't on this work order.");
      const quantity = amount(got.quantity, "What arrived");
      const item = (await ctx.db.get(got.itemId))!;
      let stock = await stockAt(ctx, ctx.companyId, order.propertyId, got.itemId);
      if (!stock) stock = (await ctx.db.get(await ctx.db.insert("siteSupplies", { companyId: ctx.companyId, ...(order.propertyId ? { propertyId: order.propertyId } : {}), itemId: got.itemId, suppliedBy: "company", onHand: 0, updatedAt: Date.now() })))!;
      line.received = round(line.received + quantity);
      await applyMove(ctx, ctx.company, stock, { kind: "receive", quantity, workOrderId: order._id, key: `${args.key}:${got.itemId}`, by: ctx.member._id });
      words.push(`${countWords(quantity, item.unit)} of ${item.name}`);
    }
    if (!words.length) throw userError("Enter what arrived.");
    const done = lines.every((line) => line.received >= line.quantity);
    await change(ctx, order, { lines, ...(done ? { state: "done" as const, outcome: "Everything arrived." } : {}) }, `Received ${words.join(", ")}`);
    return { done, repeated: false };
  },
});

/** Closes it with what happened. A restock can be closed short; a repair can put its equipment back to work. */
export const finish = companyMutation({
  supervisor: true,
  fullPlan: true,
  args: { orderId: v.id("workOrders"), revision: v.number(), outcome: v.string(), equipmentWorks: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const order = await owned(ctx, args.orderId);
    if (order.state === "done") return null;
    fresh(order, args.revision);
    if (order.state !== "approved") throw userError(order.state === "requested" ? "An Owner or Manager approves it first." : `This work order is already ${STATE_WORDS[order.state].toLowerCase()}.`);
    const outcome = text(args.outcome, "What happened", 500);
    await change(ctx, order, { state: "done", outcome }, `Done: ${outcome}`);
    const equipment = args.equipmentWorks && order.equipmentId ? await ctx.db.get(order.equipmentId) : null;
    if (equipment && equipment.status !== "working")
      await ctx.db.patch(equipment._id, { status: "working", history: [...equipment.history, { at: Date.now(), by: ctx.member._id, text: `Working: work order ${order.number}` }].slice(-50), revision: equipment.revision + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "work_order.done", actor: byMember(ctx), subject: { table: "workOrders", id: order._id }, data: {} });
    return null;
  },
});

export const cancel = companyMutation({
  supervisor: true,
  fullPlan: true,
  args: { orderId: v.id("workOrders"), revision: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    const order = await owned(ctx, args.orderId);
    fresh(order, args.revision);
    if (!isOpen(order)) throw userError(`This work order is already ${STATE_WORDS[order.state].toLowerCase()}.`);
    // The person who asked can take back their own request; once approved, an Owner or Manager decides.
    if (!isManager(ctx.role) && (order.createdBy !== ctx.member._id || order.state !== "requested")) throw userError("An Owner or Manager cancels this one.");
    await change(ctx, order, { state: "cancelled" }, `Cancelled: ${text(args.reason, "Why", 300)}`);
    return null;
  },
});
