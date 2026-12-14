/**
 * Dispatch's callout cover on the builder canvas (docs/workflows/11-builder-canvas.md): a cleaner drops out, Dispatch
 * offers the visit, and it is covered or comes to you. Care's draft for the customer can go on the covered way.
 * Compiles to the settings Dispatch already runs (convex/lib/workflows/callout.ts).
 */
import { CALLOUT_LIMITS, type CalloutSettings } from "../../../../convex/lib/workflows/callout";
import { beforeTheEnd, chainFrom, itemOf, nextOf, shapeProblems, wholeNumber, type BuilderGraph, type BuilderNode, type BuilderSpec, type PaletteItem } from "./model";

export const ACCEPTS = "Someone accepts";
export const NOBODY = "Nobody accepts";

export const CALLOUT_PALETTE: readonly PaletteItem[] = [
  { type: "dropout", category: "trigger", kind: "trigger", title: "A cleaner drops out", description: "A confirmed cleaner can’t make a visit: every drop-out, or only close to the visit.", min: 1, max: 1, fixed: true, defaults: { within: "any", withinHours: "24" } },
  { type: "offer", category: "action", kind: "agent", title: "Offer the visit to cleaners", description: "Asks the usual cleaner first, then others who know the home, one at a time, each with time to answer.", outcomes: [ACCEPTS, NOBODY], min: 1, max: 1, fixed: true, defaults: { offerMinutes: "20", asks: "any", maxAttempts: "3" } },
  { type: "care_update", category: "comms", kind: "message", title: "Care drafts a customer update", description: "Once someone accepts, Care drafts a note for the customer. A person reviews it; nothing goes on its own.", max: 1, defaults: {} },
  { type: "covered", category: "end", kind: "end", title: "Covered", description: "Only an acceptance counts. The cover task closes.", min: 1, max: 1, fixed: true, defaults: {} },
  { type: "to_you", category: "end", kind: "end", title: "Comes to you", description: "Dispatch stops asking and emails you each cleaner asked and what happened.", min: 1, max: 1, fixed: true, defaults: {} },
];

const find = (graph: BuilderGraph, type: string) => graph.nodes.find((node) => node.type === type);

function describe(_graph: BuilderGraph, node: BuilderNode): { title: string; summary: string } {
  if (node.type === "dropout") {
    const hours = wholeNumber(node.config.withinHours);
    return { title: "A cleaner drops out", summary: node.config.within === "limit" ? (Number.isNaN(hours) ? "Close to the visit: choose how close" : `${hours} hours or less before the visit`) : "Every drop-out" };
  }
  if (node.type === "offer") {
    const minutes = wholeNumber(node.config.offerMinutes);
    const asks = node.config.asks === "limit" ? wholeNumber(node.config.maxAttempts) : null;
    return { title: "Offer the visit to cleaners", summary: `${Number.isNaN(minutes) ? "?" : minutes} minutes each${asks === null ? ", everyone eligible" : Number.isNaN(asks) ? "" : `, up to ${asks} ${asks === 1 ? "cleaner" : "cleaners"}`}` };
  }
  const item = itemOf(CALLOUT_PALETTE, node.type);
  return { title: item?.title ?? "A step", summary: item?.description ?? "" };
}

export function calloutToGraph(value: CalloutSettings): BuilderGraph {
  const nodes: BuilderNode[] = [
    { id: "dropout-1", type: "dropout", config: { within: value.withinHours === null ? "any" : "limit", withinHours: String(value.withinHours ?? 24) } },
    { id: "offer-1", type: "offer", config: { offerMinutes: String(value.offerMinutes), asks: value.maxAttempts === null ? "any" : "limit", maxAttempts: String(value.maxAttempts ?? 3) } },
    { id: "covered-1", type: "covered", config: {} },
    { id: "to_you-1", type: "to_you", config: {} },
  ];
  const edges: BuilderGraph["edges"][number][] = [{ from: "dropout-1", to: "offer-1" }];
  if (value.careUpdate) {
    nodes.push({ id: "care_update-1", type: "care_update", config: {} });
    edges.push({ from: "offer-1", to: "care_update-1", outcome: ACCEPTS }, { from: "care_update-1", to: "covered-1" });
  } else edges.push({ from: "offer-1", to: "covered-1", outcome: ACCEPTS });
  edges.push({ from: "offer-1", to: "to_you-1", outcome: NOBODY });
  return { nodes, edges };
}

const inRange = (value: number, limit: { min: number; max: number }) => Number.isInteger(value) && value >= limit.min && value <= limit.max;

export function compileCallout(graph: BuilderGraph): { value: CalloutSettings | null; problems: string[] } {
  const problems = shapeProblems(graph, CALLOUT_PALETTE, describe);
  if (problems.length) return { value: null, problems };
  const dropout = find(graph, "dropout")!;
  const offer = find(graph, "offer")!;
  if (nextOf(graph, dropout.id)?.id !== offer.id) problems.push("Start with “Offer the visit to cleaners” right after the drop-out: that is how Dispatch covers it.");
  const accepted = chainFrom(graph, CALLOUT_PALETTE, offer.id, ACCEPTS);
  const nobody = chainFrom(graph, CALLOUT_PALETTE, offer.id, NOBODY);
  if (nobody.some((node) => node.type === "care_update")) problems.push("Care’s update goes on the “Someone accepts” way: there is nothing to tell the customer until the visit is covered.");
  if (accepted.at(-1)?.type !== "covered") problems.push("“Someone accepts” ends at Covered.");
  if (nobody.at(-1)?.type !== "to_you") problems.push("“Nobody accepts” ends at Comes to you: Dispatch never gives up on a visit silently.");
  if (accepted.some((node) => node.type === "offer") || nobody.some((node) => node.type === "offer")) problems.push("Dispatch offers the visit once; the repeats are part of that step.");

  const offerMinutes = wholeNumber(offer.config.offerMinutes);
  if (!inRange(offerMinutes, CALLOUT_LIMITS.offerMinutes)) problems.push(`The time each cleaner has to answer must be a whole number of minutes from ${CALLOUT_LIMITS.offerMinutes.min} to ${CALLOUT_LIMITS.offerMinutes.max}.`);
  const withinHours = dropout.config.within === "limit" ? wholeNumber(dropout.config.withinHours) : null;
  if (withinHours !== null && !inRange(withinHours, CALLOUT_LIMITS.withinHours)) problems.push(`The hours before the visit must be a whole number from ${CALLOUT_LIMITS.withinHours.min} to ${CALLOUT_LIMITS.withinHours.max}.`);
  const maxAttempts = offer.config.asks === "limit" ? wholeNumber(offer.config.maxAttempts) : null;
  if (maxAttempts !== null && !inRange(maxAttempts, CALLOUT_LIMITS.maxAttempts)) problems.push(`The number of cleaners asked must be a whole number from ${CALLOUT_LIMITS.maxAttempts.min} to ${CALLOUT_LIMITS.maxAttempts.max}.`);
  if (problems.length) return { value: null, problems };
  return { value: { offerMinutes, withinHours, maxAttempts, careUpdate: accepted.some((node) => node.type === "care_update") }, problems };
}

export const CALLOUT_SPEC: BuilderSpec<CalloutSettings> = {
  label: "Callout cover",
  palette: CALLOUT_PALETTE,
  toGraph: calloutToGraph,
  compile: compileCallout,
  // Care's update goes between the offer and Covered; everything else here is on the canvas once already.
  placement: (graph, type) => {
    const offer = find(graph, "offer");
    if (type === "care_update" && offer) return { after: offer.id, outcome: ACCEPTS };
    if (type === "offer") {
      const dropout = find(graph, "dropout");
      return dropout ? { after: dropout.id } : null;
    }
    if (type === "covered" && offer) return beforeTheEnd(graph, CALLOUT_PALETTE, { id: offer.id, outcome: ACCEPTS });
    if (type === "to_you" && offer) return beforeTheEnd(graph, CALLOUT_PALETTE, { id: offer.id, outcome: NOBODY });
    return null;
  },
  describe,
};
