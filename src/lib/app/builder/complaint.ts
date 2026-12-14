/**
 * Customer Care's complaint handling on the builder canvas (docs/workflows/12-complaint-handling.md): a client reports
 * a problem, Care acknowledges them and opens the review, then waits and check-ins in turn until the review finishes or
 * it comes to you. A serious concern goes straight to the Owner. Compiles to the settings Care already runs
 * (convex/lib/clientCare/complaintRule.ts checks the result).
 */
import { COMPLAINT_LIMITS, complaintProblem, hoursWords, type ComplaintSettings } from "../../../../convex/lib/clientCare/complaintRule";
import { beforeTheEnd, chainFrom, itemOf, nextOf, shapeProblems, wholeNumber, type BuilderGraph, type BuilderNode, type BuilderSpec, type PaletteItem } from "./model";

export const ORDINARY = "A concern about the work";
export const SERIOUS = "A serious concern";

export const COMPLAINT_PALETTE: readonly PaletteItem[] = [
  { type: "complaint", category: "trigger", kind: "trigger", title: "A client reports a problem", description: "By text or email, about a visit or the service. Care reads whether it is serious.", min: 1, max: 1, fixed: true, defaults: {} },
  {
    type: "acknowledge",
    category: "comms",
    kind: "message",
    title: "Acknowledge and open the review",
    description: "Care says sorry and opens the recovery case Quality and Retention review. No findings, fault, refunds or re-clean times.",
    outcomes: [ORDINARY, SERIOUS],
    min: 1,
    max: 1,
    fixed: true,
    defaults: {},
  },
  { type: "owner_now", category: "action", kind: "person", title: "Straight to the Owner", description: "A serious concern (safety, damage, theft, injury or conduct) is marked urgent for the Owner, who contacts the client.", min: 1, max: 1, fixed: true, defaults: { hours: "4" } },
  { type: "check_in", category: "comms", kind: "message", title: "Send a check-in", description: "“A quick update: Quality and Retention are still working on your request”, and the next update promised.", max: COMPLAINT_LIMITS.maxWaits - 1, defaults: {} },
  { type: "wait", category: "timing", kind: "wait", title: "Wait", description: "Hours or days until the next promised update.", defaults: { wait: "1", unit: "days" } },
  { type: "owner_end", category: "end", kind: "end", title: "With the Owner", description: "The Owner has it. Care keeps the client updated on the same check-ins and says nothing about fault.", min: 1, max: 1, fixed: true, defaults: {} },
  { type: "to_you", category: "end", kind: "end", title: "Comes to you", description: "The review is taking longer than promised: you decide what to tell the client. Any return offer still waits.", min: 1, max: 1, fixed: true, defaults: {} },
];

const find = (graph: BuilderGraph, type: string) => graph.nodes.find((node) => node.type === type);

const hoursOf = (node: BuilderNode): number => {
  const wait = wholeNumber(node.config.wait);
  return node.config.unit === "hours" ? wait : wait * 24;
};

/** Where a wait or check-in sits on the ordinary way: which update it leads to. */
function placeOf(graph: BuilderGraph, node: BuilderNode): number | null {
  const ack = find(graph, "acknowledge");
  if (!ack) return null;
  const chain = chainFrom(graph, COMPLAINT_PALETTE, ack.id, ORDINARY);
  const at = chain.findIndex((one) => one.id === node.id);
  if (at < 0) return null;
  return chain.slice(0, at + 1).filter((one) => one.type === (node.type === "wait" ? "wait" : "check_in")).length;
}

function describe(graph: BuilderGraph, node: BuilderNode): { title: string; summary: string } {
  if (node.type === "owner_now") {
    const hours = wholeNumber(node.config.hours);
    return { title: "Straight to the Owner", summary: Number.isNaN(hours) ? "Choose when their check is due" : `Their check is due within ${hoursWords(hours)}; no time is promised to the client.` };
  }
  if (node.type === "wait") {
    const place = placeOf(graph, node);
    const hours = hoursOf(node);
    const next = nextOf(graph, node.id);
    const title = place === 1 ? "Wait for the first update" : place ? `Wait before update ${place}` : "Wait";
    return { title, summary: Number.isNaN(hours) ? "Choose how long" : `${hoursWords(hours)}${next?.type === "to_you" ? ", then it comes to you" : ""}` };
  }
  if (node.type === "check_in") {
    const place = placeOf(graph, node);
    return { title: place ? `Send check-in ${place}` : "Send a check-in", summary: "The review is still running; the next update is promised." };
  }
  const item = itemOf(COMPLAINT_PALETTE, node.type);
  return { title: item?.title ?? "A step", summary: item?.description ?? "" };
}

const waitConfig = (hours: number) => (hours % 24 === 0 ? { wait: String(hours / 24), unit: "days" } : { wait: String(hours), unit: "hours" });

export function complaintToGraph(value: ComplaintSettings): BuilderGraph {
  const nodes: BuilderNode[] = [
    { id: "complaint-1", type: "complaint", config: {} },
    { id: "acknowledge-1", type: "acknowledge", config: {} },
    { id: "owner_now-1", type: "owner_now", config: { hours: String(value.seriousHours) } },
    { id: "owner_end-1", type: "owner_end", config: {} },
  ];
  const edges: BuilderGraph["edges"][number][] = [
    { from: "complaint-1", to: "acknowledge-1" },
    { from: "acknowledge-1", to: "owner_now-1", outcome: SERIOUS },
    { from: "owner_now-1", to: "owner_end-1" },
  ];
  let previous: { from: string; outcome?: string } = { from: "acknowledge-1", outcome: ORDINARY };
  value.waits.forEach((hours, index) => {
    const wait = `wait-${index + 1}`;
    nodes.push({ id: wait, type: "wait", config: waitConfig(hours) });
    edges.push({ from: previous.from, to: wait, ...(previous.outcome ? { outcome: previous.outcome } : {}) });
    if (index < value.waits.length - 1) {
      const checkIn = `check_in-${index + 1}`;
      nodes.push({ id: checkIn, type: "check_in", config: {} });
      edges.push({ from: wait, to: checkIn });
      previous = { from: checkIn };
    } else previous = { from: wait };
  });
  nodes.push({ id: "to_you-1", type: "to_you", config: {} });
  edges.push({ from: previous.from, to: "to_you-1", ...(previous.outcome ? { outcome: previous.outcome } : {}) });
  return { nodes, edges };
}

export function compileComplaint(graph: BuilderGraph): { value: ComplaintSettings | null; problems: string[] } {
  const problems = shapeProblems(graph, COMPLAINT_PALETTE, describe);
  if (problems.length) return { value: null, problems };
  const complaint = find(graph, "complaint")!;
  const ack = find(graph, "acknowledge")!;
  const owner = find(graph, "owner_now")!;
  if (nextOf(graph, complaint.id)?.id !== ack.id) problems.push("Start with “Acknowledge and open the review” right after the report: Care always answers the client first.");
  const serious = chainFrom(graph, COMPLAINT_PALETTE, ack.id, SERIOUS);
  if (serious[0]?.id !== owner.id || serious.at(-1)?.type !== "owner_end" || serious.length !== 2) problems.push("“A serious concern” goes straight to the Owner and ends With the Owner.");
  const ordinary = chainFrom(graph, COMPLAINT_PALETTE, ack.id, ORDINARY);
  if (ordinary.some((node) => node.type === "owner_now" || node.type === "owner_end")) problems.push("The Owner’s steps belong on “A serious concern”.");
  if (ordinary.at(-1)?.type !== "to_you") problems.push("“A concern about the work” ends at Comes to you: Care never lets a slow review go quiet.");
  const waits: number[] = [];
  if (!problems.length) {
    for (let i = 0; i < ordinary.length - 1; i += 1) {
      const node = ordinary[i];
      const expected = i % 2 === 0 ? "wait" : "check_in";
      if (node.type !== expected) {
        problems.push(node.type === "check_in" ? "Each check-in needs a Wait right before it, so Care knows when it is due." : "After each Wait comes a check-in or the ending. Join two waits into one.");
        break;
      }
      if (node.type === "wait") {
        const hours = hoursOf(node);
        if (Number.isNaN(hours) || hours < 1) {
          problems.push(`${describe(graph, node).title}: a whole number of hours or days.`);
          break;
        }
        waits.push(hours);
      }
    }
    if (!problems.length && ordinary.at(-2)?.type !== "wait") problems.push(ordinary.length < 2 ? "Add a Wait after the acknowledgment: when the client is promised their first update." : "After the last check-in, add a Wait: how long Care waits before it comes to you.");
  }
  const seriousHours = wholeNumber(owner.config.hours);
  const value = { waits, seriousHours };
  const rule = problems.length ? null : complaintProblem(value);
  if (rule) problems.push(rule);
  return problems.length ? { value: null, problems } : { value, problems };
}

export const COMPLAINT_SPEC: BuilderSpec<ComplaintSettings> = {
  label: "Complaint handling",
  palette: COMPLAINT_PALETTE,
  toGraph: complaintToGraph,
  compile: compileComplaint,
  // Waits and check-ins go before the ending on the ordinary way; everything else is on the canvas once already.
  placement: (graph, type) => {
    const ack = find(graph, "acknowledge");
    if (!ack) return null;
    if (type === "wait" || type === "check_in" || type === "to_you") return beforeTheEnd(graph, COMPLAINT_PALETTE, { id: ack.id, outcome: ORDINARY });
    if (type === "owner_now") return { after: ack.id, outcome: SERIOUS };
    if (type === "owner_end") {
      const owner = find(graph, "owner_now");
      return owner ? beforeTheEnd(graph, COMPLAINT_PALETTE, { id: owner.id }) : null;
    }
    return null;
  },
  describe,
};
