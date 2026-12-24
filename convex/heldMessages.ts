/**
 * Staff › Operations › Testing: messages that are waiting, by why (docs/sms/held-messages.md). Read-only. Each reason is
 * its own row with its count, its oldest and who can end it, because "four texts are held" can be four different
 * things. Never a recipient, a number, a company's words or a name of a person.
 *
 * There is no "send them all": a held message goes by itself once what held it ends, one at a time, each asked the
 * sending policy again (convex/messaging.ts claim), and closes unsent once it is too old to be true.
 */
import type { Doc } from "./_generated/dataModel";
import { staffQuery } from "./lib/builders";
import { heldTooLong } from "./lib/messaging/heldAge";

const CAP = 1000;

export const HOLD_KINDS = ["quiet_hours", "registration", "sender", "consent", "paused_by_owner", "agent_stopped", "workflow_hold", "provider", "selestial_funds", "company_funds", "inbox", "other"] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];

const KIND: Record<HoldKind, { label: string; who: string; fix: string }> = {
  quiet_hours: { label: "Quiet hours", who: "Nobody", fix: "They go by themselves when quiet hours end." },
  registration: { label: "Texting registration", who: "The Owner, then the carriers", fix: "Finish or wait for the carrier registration under Texting." },
  sender: { label: "Sending setup", who: "The Owner", fix: "Finish the sender name, number or email address under Email & texting." },
  consent: { label: "Permission or a weekly limit", who: "Nobody", fix: "They wait for the person's permission or for the week to pass. Never send around it." },
  paused_by_owner: { label: "Paused by the Owner", who: "The Owner", fix: "They go when the Owner resumes messages." },
  agent_stopped: { label: "Agent paused or no plan", who: "The Owner", fix: "Resume the agent or choose a plan; a person can still send." },
  workflow_hold: { label: "Workflow on hold", who: "The Owner", fix: "They go when the workflow is resumed." },
  provider: { label: "Provider not answering", who: "Selestial", fix: "Check Key health and the provider's status page. They go by themselves once it answers." },
  selestial_funds: { label: "Selestial's provider balance", who: "Selestial", fix: "Check the Telnyx balance under Connections. Adding money is a person's decision." },
  company_funds: { label: "Company's messaging balance", who: "The Owner", fix: "The Owner adds messaging balance under Plan & usage." },
  inbox: { label: "Waiting for an inbox", who: "The Owner", fix: "Reconnect the inbox the message was planned for." },
  other: { label: "Something else", who: "Selestial", fix: "Open the company's Communications to see the message's own reason." },
};

/** Why a message waits, from its codes first and its own words only when an older row has no code. Pure. */
export function holdKind(message: Pick<Doc<"messages">, "refusal" | "holdReason" | "problem">): HoldKind {
  // A hold with a reason of its own is that, whatever an earlier check left in `refusal`.
  if (message.holdReason === "messaging_balance" || message.holdReason === "messaging_limit" || message.holdReason === "billing_unavailable") return "company_funds";
  const code = message.holdReason === "provider_paused" ? "provider_paused" : (message.refusal ?? message.holdReason ?? "");
  if (code === "quiet_hours") return "quiet_hours";
  if (code === "not_registered") return "registration";
  if (code === "sender_not_ready") return /registration|carrier/i.test(message.problem ?? "") ? "registration" : "sender";
  if (code === "no_permission" || code === "frequency" || code === "suppressed") return "consent";
  if (code === "messaging_paused") return "paused_by_owner";
  if (code === "agent_paused" || code === "no_plan" || code === "conversation_owned") return "agent_stopped";
  if (code === "workflow_held") return "workflow_hold";
  if (code === "provider_paused") return "provider";
  if (/inbox/.test(code)) return "inbox";
  const words = (message.problem ?? "").toLowerCase();
  if (/sending hours|quiet/.test(words)) return "quiet_hours";
  if (/balance|credit|funds/.test(words)) return /selestial/.test(words) ? "selestial_funds" : "company_funds";
  return "other";
}

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_status_attempted", (q) => q.eq("status", "held"))
      .take(CAP + 1);
    const groups = new Map<string, { kind: HoldKind; channel: "sms" | "email"; count: number; oldestAt: number; tooOld: number; companies: Set<string> }>();
    for (const row of rows.slice(0, CAP)) {
      const kind = holdKind(row);
      const channel = row.channel ?? "sms";
      const key = `${kind}:${channel}`;
      const group = groups.get(key) ?? { kind, channel, count: 0, oldestAt: row.queuedAt, tooOld: 0, companies: new Set<string>() };
      group.count += 1;
      group.oldestAt = Math.min(group.oldestAt, row.queuedAt);
      if (heldTooLong(row, now)) group.tooOld += 1;
      group.companies.add(row.companyId);
      groups.set(key, group);
    }
    return {
      now,
      total: Math.min(rows.length, CAP),
      capped: rows.length > CAP,
      groups: [...groups.values()].sort((a, b) => a.oldestAt - b.oldestAt).map(({ companies, ...group }) => ({ ...group, ...KIND[group.kind], companies: companies.size })),
    };
  },
});
