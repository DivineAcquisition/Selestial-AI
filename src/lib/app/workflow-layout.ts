/**
 * Where each step of a workflow goes on the map, worked out with dagre so it can be tested without a browser.
 * Only the map imports this, so dagre loads with the map and not with every page that lists a workflow.
 */
import dagre from "@dagrejs/dagre";

import { STEP_SIZE, type FlowDefinition, type Point } from "./workflow-graph";

export type FlowLayout = {
  width: number;
  height: number;
  /** Each step's top-left corner. */
  steps: Record<string, Point>;
  links: { from: string; to: string; points: Point[]; label?: { text: string; x: number; y: number } }[];
};

/** Rough width of an outcome label, so the layout leaves it room. */
const labelWidth = (text: string) => Math.min(160, 20 + text.length * 6);

/** Lays the workflow out top to bottom. Loops are routed around the steps they skip. */
export function layoutFlow(flow: FlowDefinition, size: { width: number; height: number } = STEP_SIZE): FlowLayout {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({ rankdir: "TB", nodesep: 48, ranksep: 56, edgesep: 24, marginx: 16, marginy: 16 });
  graph.setDefaultEdgeLabel(() => ({}));
  const known = new Map(flow.steps.map((step) => [step.id, step]));
  for (const step of flow.steps) graph.setNode(step.id, { width: size.width, height: size.height });
  const links = flow.links.filter((link) => known.has(link.from) && known.has(link.to));
  // A step's first way forward is its usual path: weighted so the layout keeps it short and straight, and the
  // other outcomes branch off it.
  const first = new Set(flow.steps.map((step) => links.find((link) => link.from === step.id)).filter(Boolean));
  links.forEach((link, index) => {
    const weight = first.has(link) ? 4 : 1;
    graph.setEdge(link.from, link.to, link.outcome ? { weight, width: labelWidth(link.outcome), height: 20, labelpos: "c" } : { weight }, String(index));
  });
  dagre.layout(graph);

  const steps: Record<string, Point> = {};
  for (const step of flow.steps) {
    const node = graph.node(step.id);
    steps[step.id] = { x: node.x - size.width / 2, y: node.y - size.height / 2 };
  }
  const routed = links.map((link, index) => {
    const edge = graph.edge({ v: link.from, w: link.to, name: String(index) });
    const points = (edge?.points ?? []).map((point: Point) => ({ x: point.x, y: point.y }));
    return {
      from: link.from,
      to: link.to,
      points,
      ...(link.outcome && edge && typeof edge.x === "number" && typeof edge.y === "number" ? { label: { text: link.outcome, x: edge.x, y: edge.y } } : {}),
    };
  });
  const { width = 0, height = 0 } = graph.graph();
  return { width, height, steps, links: routed };
}
