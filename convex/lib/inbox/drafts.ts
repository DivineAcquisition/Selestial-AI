/**
 * Agent texts waiting for a person, shown inline in the conversation they would go into (docs/inbox/00-architecture.md §5).
 *
 * Care, Sales and Retention each prepare their own texts and ask for approval in their own records. None of them is
 * linked to the Inbox conversation directly, so the waiting texts are read once for the company and matched to a
 * conversation: a Care step by the thread its request came from, a Sales or Retention text by the customer at the
 * conversation's number. Only texts are shown (an email draft belongs to the email thread). Approving or skipping
 * one goes through the approval itself (approvals.decide), with every rule that applies there.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { OPEN_STATUSES } from "../clientCare/schema";
import type { Agent } from "../statuses";

export type Draft = {
  approvalId: Id<"approvals">;
  agent: Agent;
  /** What the agent wants to do, in its own words. */
  summary: string;
  /** The text that would go. "{link}" stays: the agent puts the customer's link in when it sends. */
  body: string;
  createdAt: number;
  /** What it matches a conversation by. */
  customerId: Id<"customers"> | null;
  thread: { conversationId: Id<"smsConversations"> | null; address: string } | null;
};

const SCAN = 200;

/** Every agent text waiting for approval in this company, oldest first. Bounded. */
export async function waitingDrafts(ctx: QueryCtx, companyId: Id<"companies">): Promise<Draft[]> {
  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", "pending"))
    .take(SCAN);
  if (pending.length === 0) return [];
  const approvals = new Map(pending.map((a) => [a._id as string, a]));
  const out: Draft[] = [];
  const add = (approvalId: Id<"approvals"> | undefined, body: string | undefined, createdAt: number, customerId: Id<"customers"> | null, thread: Draft["thread"]) => {
    const approval = approvalId ? approvals.get(approvalId) : undefined;
    if (!approval || !body) return;
    approvals.delete(approvalId as string);
    out.push({ approvalId: approval._id, agent: approval.agent, summary: approval.summary, body, createdAt, customerId, thread });
  };

  // Customer Care: steps waiting for approval, in the thread their request came from.
  const steps = await ctx.db
    .query("careSteps")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "awaiting_approval"))
    .take(SCAN);
  for (const step of steps) {
    if (step.message?.channel !== "sms") continue;
    const request = await ctx.db.get(step.requestId);
    if (!request || !OPEN_STATUSES.includes(request.status) || request.conversation.channel !== "sms") continue;
    add(step.approvalId, step.message.body, step.createdAt, request.customerId, { conversationId: request.conversation.smsConversationId ?? null, address: request.conversation.address });
  }

  // Retention: texts proposed or waiting for approval, by the case's customer.
  for (const status of ["awaiting_approval", "proposed"] as const) {
    const actions = await ctx.db
      .query("retentionActions")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(SCAN);
    for (const action of actions) {
      if (action.message?.channel !== "sms") continue;
      const row = await ctx.db.get(action.caseId);
      if (row) add(action.approvalId, action.message.body, action.createdAt, row.customerId, null);
    }
  }

  // Sales: quotes and replies prepared for the customer.
  for (const status of ["awaiting_approval", "prepared"] as const) {
    const actions = await ctx.db
      .query("salesActions")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(SCAN);
    for (const action of actions) if (action.channel === "sms") add(action.approvalId, action.body, action.createdAt, action.customerId, null);
  }

  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** The waiting texts that belong in this conversation. */
export function draftsFor(all: Draft[], conversation: Pick<Doc<"smsConversations">, "_id" | "address">, customerIds: readonly string[]): Draft[] {
  const customers = new Set(customerIds);
  return all.filter((d) => (d.thread ? d.thread.conversationId === conversation._id || d.thread.address === conversation.address : d.customerId !== null && customers.has(d.customerId)));
}
