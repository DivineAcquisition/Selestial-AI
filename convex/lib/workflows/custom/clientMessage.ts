/**
 * A message a workflow sends an existing client: an update about their visit, or a check-in. Planned into the same
 * `messages` table as everything the team sends a client (clientConversations.ts, notices/engine.ts) and sent
 * through the same door, so permission, quiet hours, pauses and suppressions decide here too. The agent it belongs to
 * is named on it, so pausing that agent holds it.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { intentFor, targetsOf } from "../../clients/conversations";
import { readProfile } from "../../compliance/profile";
import { recordEvent } from "../../events";
import { emailProvider } from "../../messaging/email";
import { messageByKey, type SendIntent } from "../../messaging/outbox";
import { startingState } from "../../messaging/planning";
import { checkSend, type PolicyCode } from "../../messaging/policy";
import { textingProvider } from "../../quo/route";
import { oneStop } from "../../text";

export type ClientMessage = {
  company: Doc<"companies">;
  customer: Doc<"customers">;
  agent: "customer-care" | "retention";
  /** best: a text when the policy allows one, otherwise an email. */
  channel: "best" | "email" | "sms";
  subject: string;
  /** Read again for the channel it goes by: a text carries no subject. */
  body: string;
  about?: Doc<"messages">["about"];
  jobId?: Id<"jobs">;
  /** The visit's start, when the words name it and it is still to come. */
  visitAt?: number;
  dedupeKey: string;
  workflowRunId: Id<"customWorkflowRuns">;
  /** An invitation to come back, not word about a service they have: it needs their yes to marketing, the mailing address and a way to stop. */
  marketing?: boolean;
};

/** Plans one message. Asked twice with the same key, it answers with the first. */
export async function queueClientUpdate(ctx: MutationCtx, planned: ClientMessage): Promise<Doc<"messages">> {
  const { company, customer } = planned;
  const existing = await messageByKey(ctx, company._id, planned.dedupeKey);
  if (existing) return existing;
  const now = Date.now();
  const own = (await targetsOf(ctx, customer))[0];
  const channels = planned.channel === "best" ? (["sms", "email"] as const) : ([planned.channel] as const);
  type Try = { channel: "sms" | "email"; to: string | null; provider: string | undefined; intent: SendIntent; problem: string | null; code: PolicyCode | null; retryAt?: number };
  let chosen: Try | null = null;
  for (const channel of channels) {
    const to = own.address[channel];
    const provider = channel === "email" ? emailProvider() : await textingProvider(ctx, company._id, to);
    const intent: SendIntent = { ...intentFor(customer, own, channel, "agent"), agent: planned.agent, origin: "follow_up", ...(planned.marketing ? { category: "marketing" as const, origin: "win_back" as const } : {}) };
    const one: Try = { channel, to, provider: provider?.name, intent, problem: null, code: null };
    if (!to) one.problem = channel === "sms" ? "There is no valid phone number to send to." : "There is no valid email address to send to.";
    else if (!provider) one.problem = channel === "email" ? "Email isn't connected for Selestial yet." : "Texting isn't connected for Selestial yet.";
    else {
      const answer = await checkSend(ctx, { companyId: company._id, channel, to, now, ...intent });
      if (!answer.ok) Object.assign(one, { problem: answer.words, code: answer.code, retryAt: answer.retryAt });
    }
    // The first way that can go now, or later by itself. A way that is refused outright is passed over for the next.
    if (!chosen || (chosen.problem && chosen.retryAt === undefined)) chosen = one;
    if (!one.problem) break;
  }
  const { channel, to, provider, intent, problem, code, retryAt } = chosen!;
  const start = startingState({ problem, code, retryAt, now });
  const email = channel === "email";
  const messageId = await ctx.db.insert("messages", {
    companyId: company._id,
    purpose: planned.marketing ? "return_offer" : "customer_message",
    channel,
    subject: email ? planned.subject : undefined,
    ...(email ? { replyTo: (await readProfile(ctx, company._id)).identity.supportEmail ?? undefined } : {}),
    customerId: customer._id,
    draftedBy: "agent",
    agent: planned.agent,
    ...(planned.about ? { about: planned.about } : {}),
    ...(planned.jobId ? { jobId: planned.jobId } : {}),
    // The time its words name, asked again as it goes: a visit moved while it waited is never reminded at its old time.
    ...(planned.visitAt !== undefined ? { visitAt: planned.visitAt } : {}),
    workflowRunId: planned.workflowRunId,
    to: start.status === "not_sent" ? undefined : (to ?? undefined),
    body: oneStop(planned.body),
    dedupeKey: planned.dedupeKey,
    status: start.status,
    attempts: 0,
    provider,
    problem: problem ?? undefined,
    ...start.fields,
    queuedAt: now,
  });
  if (start.status !== "not_sent" && to) await ctx.db.insert("sendIntents", { companyId: company._id, messageId, channel, address: to, at: now, ...intent });
  await recordEvent(ctx, { companyId: company._id, type: `message.${start.status}`, actor: { kind: "agent", agent: planned.agent }, subject: { table: "messages", id: messageId }, data: { purpose: planned.marketing ? "return_offer" : "customer_message", channel, customerId: customer._id, ...(code ? { policy: code } : {}) } });
  if (start.status === "queued") await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId });
  if (start.status === "held") await ctx.scheduler.runAt(retryAt!, internal.messaging.deliver, { messageId });
  return (await ctx.db.get(messageId))!;
}
