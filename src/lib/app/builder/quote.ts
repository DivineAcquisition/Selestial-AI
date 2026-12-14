/**
 * Sales' quote follow-up on the builder canvas (docs/workflows/11-builder-canvas.md): a quote is sent, then waits and
 * reminders in turn, then it comes to you. Compiles to the waits and kinds of work Sales already runs
 * (convex/lib/workflows/quoteWords.ts); the reminder's wording is edited once, for every reminder, in the designer.
 */
import { QUOTE_RULE_LIMITS, stepsProblem, stepWords, type QuoteStep, type WaitUnit } from "../../../../convex/lib/sales/quoteSteps";
import { SERVICE_KINDS, type ServiceKind } from "../../../../convex/lib/sales/serviceKinds";
import { kindsWords } from "../../../../convex/lib/workflows/quoteWords";
import { beforeTheEnd, chainFrom, itemOf, shapeProblems, wholeNumber, type BuilderGraph, type BuilderNode, type BuilderSpec, type PaletteItem } from "./model";

export type QuoteShape = { kinds: ServiceKind[]; steps: QuoteStep[] };

const UNITS: readonly WaitUnit[] = ["business_days", "days", "hours"];

export const QUOTE_PALETTE: readonly PaletteItem[] = [
  { type: "quote_sent", category: "trigger", kind: "trigger", title: "A quote is sent", description: "Sales starts this the moment it sends a quote, for the kinds of work you choose.", min: 1, max: 1, fixed: true, defaults: { kinds: [...SERVICE_KINDS] } },
  { type: "quote_reminder", category: "comms", kind: "message", title: "Send a quote reminder", description: "Checks in on the quote with its private link, on the channel the customer used.", max: QUOTE_RULE_LIMITS.steps, defaults: {} },
  { type: "wait", category: "timing", kind: "wait", title: "Wait", description: "Hours, days or business days, counted from the message before.", defaults: { wait: "3", unit: "days" } },
  { type: "to_you", category: "end", kind: "end", title: "Comes to you", description: "Sales sends no more. Close the quote, defer it, or reach out yourself.", min: 1, max: 1, fixed: true, defaults: {} },
];

const kindsOf = (node: BuilderNode | undefined): ServiceKind[] => {
  const raw = node?.config.kinds;
  return SERVICE_KINDS.filter((kind) => Array.isArray(raw) && raw.includes(kind));
};

const unitOf = (node: BuilderNode): WaitUnit => (UNITS.includes(node.config.unit as WaitUnit) ? (node.config.unit as WaitUnit) : "days");

function trigger(graph: BuilderGraph) {
  return graph.nodes.find((node) => node.type === "quote_sent");
}

/** The position of a reminder or wait among the reminders, from 1. */
function reminderNumber(graph: BuilderGraph, node: BuilderNode): number | null {
  const start = trigger(graph);
  if (!start) return null;
  const chain = chainFrom(graph, QUOTE_PALETTE, start.id);
  const at = chain.findIndex((one) => one.id === node.id);
  if (at < 0) return null;
  const reminders = chain.slice(0, at + 1).filter((one) => one.type === "quote_reminder").length;
  return node.type === "wait" ? reminders + 1 : reminders;
}

function describe(graph: BuilderGraph, node: BuilderNode): { title: string; summary: string } {
  const number = reminderNumber(graph, node);
  if (node.type === "quote_sent") return { title: "A quote is sent", summary: kindsOf(node).length ? kindsWords(kindsOf(node)) : "No kinds of work chosen" };
  if (node.type === "quote_reminder") return { title: number ? `Send reminder ${number}` : "Send a quote reminder", summary: "With its link, on the channel they used." };
  if (node.type === "wait") {
    const wait = wholeNumber(node.config.wait);
    return { title: number ? `Wait before reminder ${number}` : "Wait", summary: Number.isNaN(wait) ? "Choose how long" : stepWords({ wait, unit: unitOf(node) }, number === 1) };
  }
  if (node.type === "to_you") return { title: "Comes to you", summary: "After the last reminder, Sales sends no more." };
  return { title: itemOf(QUOTE_PALETTE, node.type)?.title ?? "A step", summary: "" };
}

export function quoteToGraph(value: QuoteShape): BuilderGraph {
  const nodes: BuilderNode[] = [{ id: "quote_sent-1", type: "quote_sent", config: { kinds: [...value.kinds] } }];
  const edges: BuilderGraph["edges"][number][] = [];
  let previous = "quote_sent-1";
  value.steps.forEach((step, index) => {
    const wait = `wait-${index + 1}`;
    const reminder = `quote_reminder-${index + 1}`;
    nodes.push({ id: wait, type: "wait", config: { wait: String(step.wait), unit: step.unit } }, { id: reminder, type: "quote_reminder", config: {} });
    edges.push({ from: previous, to: wait }, { from: wait, to: reminder });
    previous = reminder;
  });
  nodes.push({ id: "to_you-1", type: "to_you", config: {} });
  edges.push({ from: previous, to: "to_you-1" });
  return { nodes, edges };
}

export function compileQuote(graph: BuilderGraph): { value: QuoteShape | null; problems: string[] } {
  const problems = shapeProblems(graph, QUOTE_PALETTE, describe);
  if (problems.length) return { value: null, problems };
  const start = trigger(graph)!;
  const kinds = kindsOf(start);
  if (kinds.length === 0) problems.push("Choose at least one kind of work on “A quote is sent”.");
  const chain = chainFrom(graph, QUOTE_PALETTE, start.id);
  const steps: QuoteStep[] = [];
  for (let i = 0; i < chain.length; i += 1) {
    const node = chain[i];
    if (node.type === "to_you") break;
    if (node.type === "quote_reminder") {
      problems.push("Each reminder needs a Wait right before it, so Sales knows when it goes.");
      break;
    }
    if (node.type === "wait") {
      if (chain[i + 1]?.type !== "quote_reminder") {
        problems.push("A Wait has to be followed by a reminder. Sales only waits before sending one.");
        break;
      }
      steps.push({ wait: wholeNumber(node.config.wait), unit: unitOf(node) });
      i += 1;
    }
  }
  const timing = problems.length ? null : stepsProblem(steps);
  if (timing) problems.push(timing);
  return problems.length ? { value: null, problems } : { value: { kinds, steps }, problems };
}

export const QUOTE_SPEC: BuilderSpec<QuoteShape> = {
  label: "Quote follow-up",
  palette: QUOTE_PALETTE,
  toGraph: quoteToGraph,
  compile: compileQuote,
  placement: (graph, type) => (type === "quote_sent" ? null : beforeTheEnd(graph, QUOTE_PALETTE)),
  describe,
};
