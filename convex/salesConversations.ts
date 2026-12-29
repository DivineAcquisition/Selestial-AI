/**
 * Conversations with people who asked about service, by text and email. Voice calls are not part of
 * Sales and nothing here pretends otherwise.
 *
 * A person writing to a customer takes the conversation in the same step: the agent stops its reminders
 * and sets aside its drafts, and sends nothing more until the conversation is handed back. That is what
 * keeps two voices from answering the same customer.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { withdrawRunProposals } from "./agents/runtime/withdraw";
import { finish } from "./agents/runtime/finish";
import { activeRun } from "./agents/runtime/runs";
import { recipientsAt } from "./lib/compliance/recipients";
import { companyMutation, companyQuery } from "./lib/builders";
import { channelValidator } from "./lib/compliance/schema";
import { userError } from "./lib/errors";
import { byMember } from "./lib/events";
import { conversationAt, salesHold } from "./lib/quo/route";
import { isOpen, load, ownedOpportunity, setNext, STAGE_WORDS, takeOverConversation, unansweredMessage, view, type Opp } from "./lib/sales/agentOpportunity";
import { cardOf } from "./lib/sales/agentViews";
import { canReach, deliveryWords, queueSalesMessage } from "./lib/sales/outbox";
import { quiet } from "./lib/sales/quiet";
import { enqueueRun } from "./lib/sales/runs";

const HOUR = 60 * 60_000;

/** Every conversation, newest activity first, with the last thing said and whether it reached the customer. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = (
      await ctx.db
        .query("salesOpportunities")
        .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(300)
    )
      .map((row) => view(row))
      .filter((row): row is NonNullable<typeof row> => row !== null);
    const out = [];
    for (const row of rows) {
      const last = await ctx.db
        .query("salesMessages")
        .withIndex("by_company_opportunity", (q) => q.eq("companyId", ctx.companyId).eq("opportunityId", row._id))
        .order("desc")
        .first();
      if (!last) continue;
      const card = await cardOf(ctx, row);
      const sent = last.messageId ? await ctx.db.get(last.messageId) : null;
      out.push({
        opportunityId: row._id,
        customer: card.customer,
        service: card.service,
        stage: row.agent.stage,
        stageWords: STAGE_WORDS[row.agent.stage],
        attention: card.attention,
        attentionWords: card.attentionWords,
        channel: row.agent.channel,
        takenOver: card.takenOver,
        working: card.working,
        last: { direction: last.direction, author: last.author.kind, body: last.body.replaceAll("{link}", "[quote link]").slice(0, 160), at: last.at, delivery: sent ? deliveryWords(sent).state : null },
        // Unanswered: the customer spoke last.
        unanswered: (row.lastInboundAt ?? 0) > (row.lastOutboundAt ?? 0) && row.agent.stage !== "won" && row.agent.stage !== "closed_lost",
        at: Math.max(last.at, row.lastInboundAt ?? 0, row.lastOutboundAt ?? 0),
      });
    }
    return out.sort((a, b) => b.at - a.at);
  },
});

/** A person writes to the customer. It goes through the one sending policy like every message, and it takes the conversation. */
export const send = companyMutation({
  fullPlan: true,
  args: { opportunityId: v.id("salesOpportunities"), channel: channelValidator, subject: v.optional(v.string()), body: v.string(), clientKey: v.string() },
  handler: async (ctx, args) => {
    const opportunity = await ownedOpportunity(ctx, ctx.companyId, args.opportunityId);
    const customer = await ctx.db.get(opportunity.customerId);
    if (!customer) throw userError("The customer record no longer exists.");
    const body = args.body.trim();
    if (body.length < 2) throw userError("Write the message first.");
    if (body.length > (args.channel === "sms" ? 1200 : 6000)) throw userError(args.channel === "sms" ? "Keep a text under 1,200 characters." : "Keep an email under 6,000 characters.");
    if (/\{link\}/.test(body)) throw userError("A quote link is added by sending the quote from the quote itself.");
    const reach = await canReach(ctx, ctx.companyId, customer, args.channel, byMember(ctx));
    if (!reach.ok && reach.code !== "quiet_hours") return { ok: false as const, detail: reach.words };
    const now = Date.now();
    // A person writing takes the conversation: the agent's reminders and drafts stop in the same step.
    if (!opportunity.agent.takeover) await takeOverConversation(ctx, opportunity, ctx.member);
    const held = await load(ctx, opportunity._id);
    await ctx.db.patch(opportunity._id, { humanTouches: held.agent.humanTouches + 1, channel: args.channel });
    const fresh = await load(ctx, opportunity._id);
    const message = await queueSalesMessage(ctx, { company: ctx.company, opportunity: fresh, customer, purpose: "sales_reply", channel: args.channel, subject: args.channel === "email" ? args.subject?.trim().slice(0, 200) || `Your request to ${ctx.company.name}` : undefined, body, links: [], dedupeKey: `sales-manual:${ctx.member._id}:${args.clientKey.slice(0, 80)}`, actor: byMember(ctx) });
    await setNext(ctx, await load(ctx, opportunity._id), { what: `You replied to ${customer.name}. Hand the conversation back to the agent when you are done.`, by: "owner", dueAt: now + 24 * HOUR }, byMember(ctx));
    return message.status === "not_sent" ? { ok: false as const, detail: message.problem ?? "The message could not be sent." } : { ok: true as const, detail: message.status === "held" ? (message.problem ?? "It goes when quiet hours end.") : "Sent." };
  },
});

/** A note for the team. It is never sent to the customer. */
export const note = companyMutation({
  fullPlan: true,
  args: { opportunityId: v.id("salesOpportunities"), body: v.string() },
  handler: async (ctx, args) => {
    const opportunity = await ownedOpportunity(ctx, ctx.companyId, args.opportunityId);
    const body = args.body.trim();
    if (body.length < 2 || body.length > 2000) throw userError("Write a note of up to 2,000 characters.");
    await ctx.db.insert("salesMessages", { companyId: ctx.companyId, opportunityId: opportunity._id, customerId: opportunity.customerId, direction: "note", channel: "internal", author: { kind: "member", memberId: ctx.member._id }, body, at: Date.now() });
    return null;
  },
});

// ── The shared text conversation (convex/smsConversations.ts, the Quo app, HighLevel) ──────────────

/** The open opportunities Sales works by text with whoever has this number. */
async function byTextWith(ctx: MutationCtx, companyId: Id<"companies">, address: string): Promise<{ opportunity: Opp; name: string }[]> {
  const out: { opportunity: Opp; name: string }[] = [];
  for (const person of await recipientsAt(ctx, companyId, "sms", address)) {
    if (person.kind !== "customer") continue;
    const customerId = person.id as Id<"customers">;
    const name = (await ctx.db.get(customerId))?.name ?? "The customer";
    const rows = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
      .take(50);
    for (const row of rows) {
      if (row.intake === undefined || (row.channel ?? "sms") !== "sms") continue;
      const opportunity = await load(ctx, row._id);
      if (!opportunity.agent.takeover && (isOpen(opportunity.agent.stage) || opportunity.agent.stage === "deferred")) out.push({ opportunity, name });
    }
  }
  return out;
}

/**
 * Someone answered this person from Quo or HighLevel, or took the conversation in the Inbox. What Sales had waiting for
 * them ends here: its reminders, its drafts, the approvals asking about them and the run behind those. Nobody is left
 * holding an Approve button for a greeting the person has already had (production, December 28, 2026).
 */
export const stepBack = internalMutation({
  args: { companyId: v.id("companies"), address: v.string() },
  handler: async (ctx, args) => {
    for (const { opportunity, name } of await byTextWith(ctx, args.companyId, args.address)) {
      // Returned to the agents before this ran: there is nothing to step back from.
      if (!(await salesHold(ctx, opportunity))) continue;
      const why = "Someone at the company has this conversation now.";
      await quiet(ctx, opportunity, why, { kind: "system" });
      const run = await activeRun(ctx, args.companyId, "sales", `salesOpportunities:${opportunity._id}`);
      if (run) {
        await finish(ctx, run, "stopped", why, "cancelled");
        await withdrawRunProposals(ctx, run, null, `Withdrawn: ${why}`);
      }
      await setNext(ctx, await load(ctx, opportunity._id), { what: `Someone at your company is texting with ${name}. Sales waits until the conversation is returned to the agents in the Inbox.`, by: "customer", dueAt: Date.now() + 3 * 24 * HOUR });
    }
    return null;
  },
});

/**
 * The conversation is back with the agents: Sales answers the customer's last text, if nobody has. When somebody has, or
 * there is none, the reminders and the check-in that stopped meanwhile carry on, as when a lead is handed back.
 */
export const pickUp = internalMutation({
  args: { companyId: v.id("companies"), address: v.string() },
  handler: async (ctx, args) => {
    for (const { opportunity, name } of await byTextWith(ctx, args.companyId, args.address)) {
      if (await salesHold(ctx, opportunity)) continue;
      const waiting = await unansweredMessage(ctx, opportunity);
      // A person's own texts aren't in Sales' history. One after the customer's last text already answered it.
      const conversation = await conversationAt(ctx, args.companyId, args.address);
      if (!waiting || Math.max(conversation?.lastExternalAt ?? 0, conversation?.lastOutboundAt ?? 0) >= waiting.at) {
        // Before a quote, Sales would ask again for what the customer told the person. The person says what is next.
        if (waiting && !["quote_sent", "booking_pending", "deferred"].includes(opportunity.agent.stage)) {
          await setNext(ctx, opportunity, { what: `You answered ${name} yourself, so Sales hasn't read their last text. Add what they told you to this lead and ask Sales to work on it, or close it.`, by: "owner", dueAt: Date.now() + 24 * HOUR });
          continue;
        }
        const back = await setNext(ctx, opportunity, { what: "Pick the conversation back up", by: "sales", dueAt: Date.now() });
        await enqueueRun(ctx, back, { trigger: "resume", key: `returned:${opportunity._id}:${opportunity.agent.revision}:${conversation?.ownerChangedAt ?? 0}` });
        continue;
      }
      await enqueueRun(ctx, opportunity, { trigger: "reply", key: `returned:${opportunity._id}:${opportunity.agent.revision}:${waiting._id}`, messageId: waiting._id });
    }
    return null;
  },
});
