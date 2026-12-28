/**
 * The consent check every runtime send tool runs in its review, before a send is proposed or carried out. It asks
 * the one sending policy (lib/messaging/policy.ts checkSend), so a STOP, an unsubscribe, a withdrawn permission
 * or a missing registration refuses the call at once. Quiet hours, weekly limits and a paused texting line are
 * not refusals: the send path holds the message and delivers it when allowed, and checks the policy again then.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Category, Channel, Recipient } from "../../lib/compliance/schema";
import { checkSend, type PolicyCode } from "../../lib/messaging/policy";
import type { Agent } from "../../lib/statuses";

const HELD: readonly PolicyCode[] = ["quiet_hours", "frequency", "messaging_paused"];

export async function consentProblem(ctx: MutationCtx, input: { companyId: Id<"companies">; channel: Channel; to: string; recipient?: Recipient; category: Category; conversation?: boolean; agent: Agent }): Promise<string | null> {
  const answer = await checkSend(ctx, { companyId: input.companyId, channel: input.channel, to: input.to, recipient: input.recipient, category: input.category, conversation: input.conversation, origin: "agent", agent: input.agent, now: Date.now() });
  if (answer.ok || HELD.includes(answer.code)) return null;
  return answer.words;
}
