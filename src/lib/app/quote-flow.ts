/**
 * Sales' quote follow-up as the backend runs it (docs/workflows/04-quote-follow-up.md): drawn from the owner's rule or
 * draft and the company's permission. Each step is a path in Sales' reminder planner and due-time check
 * (convex/lib/sales/agentFollowUps.ts) and its sender (convex/lib/sales/actions.ts); step ids match the contract
 * (convex/lib/workflows/catalog.ts#QUOTE_CONTRACT) and the Test run's trace. Change the code there and this with it.
 */
import { kindsWords, stepsSummary, type QuoteFollowUpSettings } from "../../../convex/lib/workflows/quoteWords";
import type { FlowDefinition, FlowLink, FlowStep } from "./workflow-graph";

const acts = (level: string | undefined) => level === "execute" || level === "execute_and_report";

export type QuoteFlowInputs = {
  settings: QuoteFollowUpSettings;
  /** The company's permission for Sales' follow-ups (sales.follow_up). */
  level: string;
  /** Whether some kinds of work are left to the Playbook's quote timing. */
  allKinds: boolean;
};

export function quoteFlow({ settings, level, allKinds }: QuoteFlowInputs): FlowDefinition {
  const count = settings.steps.length;
  const steps: FlowStep[] = [{ id: "quote", kind: "trigger", title: "A quote is sent", summary: allKinds ? "Any quote Sales sends." : `${kindsWords(settings.kinds)}: quotes Sales sends for this work.`, fixed: "Sales starts this the moment it sends the quote." }];
  const links: FlowLink[] = [];
  if (!allKinds) {
    steps.push({ id: "playbook", kind: "end", title: "Other quotes follow your Playbook", summary: "The quote timing in Follow-ups, as today." });
  }
  steps.push({ id: "stopped", kind: "end", title: "Stops", summary: "They replied, booked, declined or opted out, a person took over, or the quote expired.", fixed: "Checked again when each reminder comes due. Nothing more is sent." });
  steps.push({ id: "you", kind: "end", title: "Comes to you", summary: count ? `After reminder ${count}, Sales sends no more. Close it, defer it, or reach out yourself.` : "No reminders: it waits for the customer, then comes to you." });
  if (count === 0) {
    links.push({ from: "quote", to: "you", ...(allKinds ? {} : { outcome: kindsWords(settings.kinds) }) });
    if (!allKinds) links.push({ from: "quote", to: "playbook", outcome: "Other kinds of work" });
    links.push({ from: "quote", to: "stopped", outcome: "They answer first" });
    return { steps, links };
  }
  steps.push({ id: "wait", kind: "wait", title: `Wait: ${count} ${count === 1 ? "reminder" : "reminders"}`, summary: stepsSummary(settings.steps), fixed: "Each wait counts from the message before it. Quiet hours move a reminder to when they end." });
  links.push({ from: "quote", to: "wait", ...(allKinds ? {} : { outcome: kindsWords(settings.kinds) }) });
  if (!allKinds) links.push({ from: "quote", to: "playbook", outcome: "Other kinds of work" });
  if (level === "off") {
    links.push({ from: "wait", to: "you", outcome: "Due: Sales may not follow up" }, { from: "wait", to: "stopped", outcome: "They answer, or a person steps in" });
    return { steps, links };
  }
  const asks = !acts(level);
  if (asks) {
    steps.push({ id: "approve", kind: "person", title: "You approve the reminder", summary: "Sales drafts it and waits for you.", fixed: "A draft a reply makes stale is withdrawn, never sent." });
    links.push({ from: "wait", to: "approve", outcome: "Due, still no answer" });
  }
  steps.push({ id: "remind", kind: "message", title: "Send the reminder", summary: "Checks in on the quote, with its link, on the channel they used.", fixed: "Sent through your messaging rules: consent, opt-outs, quiet hours." });
  if (asks) links.push({ from: "approve", to: "remind", outcome: "Approved" });
  else links.push({ from: "wait", to: "remind", outcome: "Due, still no answer" });
  links.push({ from: "wait", to: "stopped", outcome: "They answer, or a person steps in" });
  if (count > 1) links.push({ from: "remind", to: "wait", outcome: "More reminders left" });
  links.push({ from: "remind", to: "you", outcome: count > 1 ? "That was the last" : undefined });
  return { steps, links };
}
