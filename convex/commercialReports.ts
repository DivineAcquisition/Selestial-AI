/**
 * The monthly report to a commercial client. It is worked out from the record each time it is opened, and goes only when an
 * Owner or Manager sends it, to the person they chose, with exactly the words they were shown.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { sendClientMessage } from "./clientConversations";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { sendCheck, targetsOf } from "./lib/clients/conversations";
import { commercialVerdict } from "./lib/commercial/access";
import { facilityOf } from "./lib/commercial/facilities";
import { siteServices } from "./lib/commercial/feeDrafts";
import { isMonth, monthOf, monthWords } from "./lib/commercial/fees";
import { buildReport, reportEmail } from "./lib/commercial/report";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { todayIn } from "./lib/sales/plans";
import { optionalText } from "./lib/text";
import { deliveryState } from "./financeMessages";

const { managerMutation, managerQuery } = entitledBuilders({ feature: "commercial_quality" });

type Ctx = QueryCtx | MutationCtx;
const rowOf = (ctx: Ctx, contractId: Id<"serviceContracts">, month: string) =>
  ctx.db
    .query("clientReports")
    .withIndex("by_contract_month", (q) => q.eq("contractId", contractId).eq("month", month))
    .unique();

function checkMonth(contract: Doc<"serviceContracts">, month: string) {
  if (!isMonth(month)) throw userError("Choose a month.");
  if (month > monthOf(todayIn(contract.timezone))) throw userError("That month hasn't started.");
}

/** The report as it would go now, who it can go to, and when it went before. */
export const preview = managerQuery({
  args: { contractId: v.id("serviceContracts"), month: v.string() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_quality");
    if (!verdict.ok) return { allowed: false as const, why: verdict.words };
    checkMonth(contract, args.month);
    const row = await rowOf(ctx, contract._id, args.month);
    const email = reportEmail(await buildReport(ctx, ctx.company, contract, args.month), row?.note ?? null);
    const customer = (await ctx.db.get(contract.customerId))!;
    // The buildings' own facility managers are offered first (convex/commercialFacilities.ts).
    const managers = new Set<string>();
    for (const site of await siteServices(ctx, contract)) {
      const id = (await facilityOf(ctx, ctx.companyId, site.propertyId))?.managerContactId;
      if (id) managers.add(id);
    }
    const people = [];
    for (const target of await targetsOf(ctx, customer)) {
      if (!target.address.email) continue;
      const answer = await sendCheck(ctx, customer, target, "email");
      people.push({ contactId: target.contactId, name: target.name, to: target.address.email, manager: target.contactId !== null && managers.has(target.contactId), problem: answer.ok ? null : answer.words, bindsTo: await bindsTo("send_client_report", { contract: contract._id, month: args.month, to: target.address.email, ...email }) });
    }
    const sent = [];
    for (const item of [...(row?.sent ?? [])].reverse()) sent.push({ to: item.to, name: item.name, at: item.at, by: (await ctx.db.get(item.by))?.name ?? "Someone", changed: item.body !== email.body, delivery: deliveryState(await ctx.db.get(item.messageId)) });
    return { allowed: true as const, month: args.month, over: args.month < monthOf(todayIn(contract.timezone)), note: row?.note ?? null, revision: row?.revision ?? 0, email, people: people.sort((a, b) => Number(b.manager) - Number(a.manager)), sent };
  },
});

/** The person's own words at the top of the report. Saving them sends nothing. */
export const saveNote = managerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), month: v.string(), revision: v.number(), note: v.string() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    checkMonth(contract, args.month);
    const row = await rowOf(ctx, contract._id, args.month);
    if ((row?.revision ?? 0) !== args.revision) throw userError("Someone else changed this report after you opened it. Reload to see their words, then make yours again.");
    const note = optionalText(args.note, "Your note", 2000);
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { note, revision: row.revision + 1, updatedAt: now });
    else await ctx.db.insert("clientReports", { companyId: ctx.companyId, contractId: contract._id, month: args.month, ...(note ? { note } : {}), revision: 1, sent: [], createdAt: now, updatedAt: now });
    return { revision: args.revision + 1 };
  },
});

/** Sends the report that was previewed. If a visit, an inspection or the note changed since, nothing goes. */
export const send = managerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), month: v.string(), contactId: v.union(v.id("clientContacts"), v.null()), to: v.string(), bindsTo: v.string() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    checkMonth(contract, args.month);
    const row = await rowOf(ctx, contract._id, args.month);
    const email = reportEmail(await buildReport(ctx, ctx.company, contract, args.month), row?.note ?? null);
    await requireSame(args.bindsTo, "send_client_report", { contract: contract._id, month: args.month, to: args.to, ...email });
    const last = row?.sent.at(-1);
    if (last && last.to === args.to && last.body === email.body && Date.now() - last.at < 10 * 60_000) return { messageId: last.messageId, repeated: true, words: null };
    const customer = (await ctx.db.get(contract.customerId))!;
    const target = (await targetsOf(ctx, customer)).find((t) => t.contactId === args.contactId);
    const message = await sendClientMessage(ctx, { customerId: customer._id, contactId: args.contactId, channel: "email", to: args.to, ...email });
    const now = Date.now();
    const entry = { to: args.to, name: target?.name ?? customer.name, ...email, messageId: message.messageId, by: ctx.member._id, at: now };
    if (row) await ctx.db.patch(row._id, { sent: [...row.sent, entry].slice(-20), revision: row.revision + 1, updatedAt: now });
    else await ctx.db.insert("clientReports", { companyId: ctx.companyId, contractId: contract._id, month: args.month, revision: 1, sent: [entry], createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.report_sent", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { month: args.month, messageId: message.messageId } });
    return { messageId: message.messageId, repeated: false, words: message.words ?? `${monthWords(args.month)}'s report is on its way to ${args.to}.` };
  },
});
