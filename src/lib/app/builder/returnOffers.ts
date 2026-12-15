/**
 * Retention's "Invite former customers back" on the builder canvas (docs/workflows/13-return-offers.md): Retention looks
 * once a day for former customers who are eligible, prepares each return offer for a person to approve, and, if you add
 * them, waits and sends one follow-up when nobody answers. Compiles to the rule Retention's daily offers run reads
 * (convex/lib/retention/returnOfferRule.ts checks the result).
 */
import { RETURN_OFFER_LIMITS, returnOfferProblem, type ReturnOfferSettings } from "../../../../convex/lib/retention/returnOfferRule";
import { beforeTheEnd, chainFrom, nextOf, shapeProblems, wholeNumber, type BuilderGraph, type BuilderNode, type BuilderSpec, type PaletteItem, itemOf } from "./model";

export const ANSWERED = "They answer or book";
export const NO_ANSWER = "No answer";

export const RETURN_OFFER_PALETTE: readonly PaletteItem[] = [
  { type: "daily", category: "trigger", kind: "trigger", title: "Retention looks daily", description: "For former customers it may contact, with no open concern and no offer in 90 days.", min: 1, max: 1, fixed: true, defaults: { afterDays: "60", perWeek: "5" } },
  { type: "offer", category: "comms", kind: "message", title: "Prepare the return offer", description: "In Retention’s standard words. It names no price, discount or anything free.", min: 1, max: 1, fixed: true, defaults: {} },
  { type: "approve", category: "action", kind: "person", title: "You approve it", description: "Every offer waits in Approvals, whatever the permission says. Held while a concern or complaint is open.", outcomes: [ANSWERED, NO_ANSWER], min: 1, max: 1, fixed: true, defaults: {} },
  { type: "wait", category: "timing", kind: "wait", title: "Wait", description: "Days with no answer before the follow-up is due.", max: 1, defaults: { days: "7" } },
  { type: "follow_up", category: "comms", kind: "message", title: "Send one follow-up", description: "“If you’d like us back, just reply here.” Also waits for your approval. Never more than one.", max: 1, defaults: {} },
  { type: "with_you", category: "end", kind: "end", title: "With you", description: "They wrote back or booked: a person reads their answer. Retention sends nothing more.", min: 1, max: 1, fixed: true, defaults: {} },
  { type: "no_answer", category: "end", kind: "end", title: "No answer", description: "After Retention’s usual wait (Timing) the case closes; they aren’t asked again for 90 days.", min: 1, max: 1, fixed: true, defaults: {} },
];

const find = (graph: BuilderGraph, type: string) => graph.nodes.find((node) => node.type === type);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

function describe(graph: BuilderGraph, node: BuilderNode): { title: string; summary: string } {
  if (node.type === "daily") {
    const after = wholeNumber(node.config.afterDays);
    const week = wholeNumber(node.config.perWeek);
    return { title: "Retention looks daily", summary: Number.isNaN(after) || Number.isNaN(week) ? "Choose who is invited and how many" : `${days(after)} after their last service, up to ${week} ${week === 1 ? "offer" : "offers"} a week` };
  }
  if (node.type === "wait") {
    const wait = wholeNumber(node.config.days);
    return { title: "Wait for an answer", summary: Number.isNaN(wait) ? "Choose how long" : `${days(wait)} after the offer${nextOf(graph, node.id)?.type === "follow_up" ? ", then the follow-up" : ""}` };
  }
  const item = itemOf(RETURN_OFFER_PALETTE, node.type);
  return { title: item?.title ?? "A step", summary: item?.description ?? "" };
}

export function returnOffersToGraph(value: ReturnOfferSettings): BuilderGraph {
  const nodes: BuilderNode[] = [
    { id: "daily-1", type: "daily", config: { afterDays: String(value.afterDays), perWeek: String(value.perWeek) } },
    { id: "offer-1", type: "offer", config: {} },
    { id: "approve-1", type: "approve", config: {} },
    { id: "with_you-1", type: "with_you", config: {} },
    { id: "no_answer-1", type: "no_answer", config: {} },
  ];
  const edges: BuilderGraph["edges"][number][] = [
    { from: "daily-1", to: "offer-1" },
    { from: "offer-1", to: "approve-1" },
    { from: "approve-1", to: "with_you-1", outcome: ANSWERED },
  ];
  if (value.followUpDays === null) edges.push({ from: "approve-1", to: "no_answer-1", outcome: NO_ANSWER });
  else {
    nodes.push({ id: "wait-1", type: "wait", config: { days: String(value.followUpDays) } }, { id: "follow_up-1", type: "follow_up", config: {} });
    edges.push({ from: "approve-1", to: "wait-1", outcome: NO_ANSWER }, { from: "wait-1", to: "follow_up-1" }, { from: "follow_up-1", to: "no_answer-1" });
  }
  return { nodes, edges };
}

export function compileReturnOffers(graph: BuilderGraph): { value: ReturnOfferSettings | null; problems: string[] } {
  const problems = shapeProblems(graph, RETURN_OFFER_PALETTE, describe);
  if (problems.length) return { value: null, problems };
  const daily = find(graph, "daily")!;
  const offer = find(graph, "offer")!;
  const approve = find(graph, "approve")!;
  if (nextOf(graph, daily.id)?.id !== offer.id || nextOf(graph, offer.id)?.id !== approve.id) problems.push("Keep “Prepare the return offer” and “You approve it” right after Retention looks: every offer waits for a person.");
  const answered = chainFrom(graph, RETURN_OFFER_PALETTE, approve.id, ANSWERED);
  if (answered.length !== 1 || answered[0].type !== "with_you") problems.push("“They answer or book” goes straight to With you: Retention never writes again after an answer.");
  const quiet = chainFrom(graph, RETURN_OFFER_PALETTE, approve.id, NO_ANSWER);
  if (quiet.at(-1)?.type !== "no_answer") problems.push("“No answer” ends at No answer.");
  let followUpDays: number | null = null;
  if (!problems.length) {
    const middle = quiet.slice(0, -1).map((node) => node.type).join(",");
    if (middle === "wait,follow_up") {
      followUpDays = wholeNumber(quiet[0].config.days);
      if (Number.isNaN(followUpDays)) problems.push("Wait for an answer: a whole number of days.");
    } else if (middle === "follow_up") problems.push("Add a Wait before the follow-up: how many days with no answer before it is due.");
    else if (middle === "wait") problems.push("After the Wait comes the follow-up. Take the Wait off for no follow-up.");
    else if (middle !== "") problems.push("On “No answer”: a Wait, then one follow-up, or nothing.");
  }
  const value = { afterDays: wholeNumber(daily.config.afterDays), perWeek: wholeNumber(daily.config.perWeek), followUpDays };
  const rule = problems.length ? null : returnOfferProblem(value);
  if (rule) problems.push(rule);
  return problems.length ? { value: null, problems } : { value, problems };
}

export const RETURN_OFFER_SPEC: BuilderSpec<ReturnOfferSettings> = {
  label: "Return offers",
  palette: RETURN_OFFER_PALETTE,
  toGraph: returnOffersToGraph,
  compile: compileReturnOffers,
  // The wait and the follow-up go on “No answer”, in that order, before its ending; everything else is on the canvas once already.
  placement: (graph, type) => {
    const approve = find(graph, "approve");
    if (!approve) return null;
    // The wait comes first on “No answer”: it says when the follow-up is due.
    if (type === "wait") return { after: approve.id, outcome: NO_ANSWER };
    if (type === "follow_up") {
      const wait = find(graph, "wait");
      return wait ? { after: wait.id } : beforeTheEnd(graph, RETURN_OFFER_PALETTE, { id: approve.id, outcome: NO_ANSWER });
    }
    if (type === "no_answer") return beforeTheEnd(graph, RETURN_OFFER_PALETTE, { id: approve.id, outcome: NO_ANSWER });
    if (type === "with_you") return { after: approve.id, outcome: ANSWERED };
    return null;
  },
  describe,
};

export { RETURN_OFFER_LIMITS };
