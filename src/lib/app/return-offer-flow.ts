/**
 * Retention's "Invite former customers back" as the backend runs it (docs/workflows/13-return-offers.md): drawn from
 * the owner's rule or draft. Each step is a path in Retention's daily offers (convex/retentionWork.ts and
 * convex/lib/retention/relationships.ts#prepareWorkflowOffers), the approval every offer waits for
 * (convex/lib/retention/actions.ts#submitAction), the hold while a concern is open and the follow-up
 * (convex/lib/retention/recovery.ts#followUpOffer). Step ids match the contract
 * (convex/lib/workflows/catalog.ts#RETURN_OFFER_CONTRACT) and the Test run's trace. Change the code there and this with it.
 */
import type { ReturnOfferSettings } from "../../../convex/lib/retention/returnOfferRule";
import { afterWords, followUpWordsFor, perWeekWords } from "../../../convex/lib/workflows/returnOffers";
import type { FlowDefinition, FlowLink, FlowStep } from "./workflow-graph";

export type ReturnOfferFlowInputs = {
  settings: ReturnOfferSettings;
  /** Retention's usual wait for a customer, in days (Retention › Timing). */
  quietDays: number;
};

export function returnOfferFlow({ settings, quietDays }: ReturnOfferFlowInputs): FlowDefinition {
  const followUp = settings.followUpDays;
  const steps: FlowStep[] = [
    { id: "daily", kind: "trigger", title: "Retention looks daily", summary: "Once a day, in your time zone.", fixed: "Only while the workflow is published and not paused." },
    { id: "eligible", kind: "agent", title: "Choose who to invite", summary: `${afterWords(settings.afterDays)}. ${perWeekWords(settings.perWeek)}, longest gone first.`, fixed: "Only former customers it may contact for marketing, with no open concern or complaint and no offer in 90 days. Anyone who chose to cancel is left to you." },
    { id: "offer", kind: "message", title: "Prepare the return offer", summary: "In Retention’s standard words, on the channel they use.", fixed: "It names no price, discount or anything free." },
    { id: "approve", kind: "person", title: "You approve it", summary: "Each offer waits in Approvals with its exact words.", fixed: "Whatever the permission says. Publishing this workflow doesn’t approve any message." },
    { id: "held", kind: "agent", title: "Held for a concern", summary: "A concern or complaint is open for them: the offer goes back to prepared.", fixed: "It can be submitted again once the concern is resolved." },
    { id: "wait", kind: "wait", title: "Wait for an answer", summary: followUp === null ? `${quietDays} ${quietDays === 1 ? "day" : "days"} (Retention’s usual wait)` : `${followUpWordsFor(followUp)}, then ${quietDays} ${quietDays === 1 ? "day" : "days"} more`, fixed: "A booking or an answer stops it at once." },
    { id: "returned", kind: "end", title: "They come back", summary: "A service is completed after the offer: the case closes as reactivated.", fixed: "Counted on the Retention overview." },
    { id: "replied", kind: "end", title: "They answer", summary: "The case comes to you to read their answer and reply.", fixed: "Retention sends nothing more on this offer." },
    { id: "no_answer", kind: "end", title: "No answer", summary: "The case closes as no response.", fixed: "They aren’t asked again for 90 days." },
  ];
  const links: FlowLink[] = [
    { from: "daily", to: "eligible" },
    { from: "eligible", to: "offer" },
    { from: "offer", to: "approve" },
    { from: "approve", to: "wait", outcome: "Approved and sent" },
    { from: "approve", to: "held", outcome: "A concern or complaint is open" },
    { from: "held", to: "approve" },
  ];
  if (followUp !== null) {
    steps.push({ id: "follow_up", kind: "message", title: "Send one follow-up", summary: "“If you’d like us back, just reply here.” It also waits for your approval.", fixed: "Never more than one, and never after they answer." });
    links.push({ from: "wait", to: "follow_up", outcome: `No answer after ${followUp} ${followUp === 1 ? "day" : "days"}` }, { from: "follow_up", to: "wait" });
  }
  links.push({ from: "wait", to: "returned", outcome: "A service is completed" }, { from: "wait", to: "replied", outcome: "They write back" }, { from: "wait", to: "no_answer", outcome: followUp === null ? "No answer" : "No answer to the follow-up" });
  return { steps, links };
}
