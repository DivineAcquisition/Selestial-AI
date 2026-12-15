"use client";

/**
 * A workflow drawn as a map, top to bottom, built on the AI Elements canvas (src/components/ai-elements). It is
 * the second view of the same definition the list shows (`WorkflowSteps`), loaded only when someone opens it.
 *
 * Read-only for now: steps cannot be dragged, joined or deleted. Tab moves through the steps in reading order;
 * Enter (or a click) opens the step beside the map. Nothing here sends or changes anything. In Preview a trail
 * (lib/app/workflow-walk.ts) marks the path walked so far, and the walk's own panel sits beside the map.
 */
import { MarkerType, type Edge as FlowEdge, type Node as FlowNode, type NodeProps, type OnNodesChange } from "@xyflow/react";
import { useCallback, useMemo, useState } from "react";

import { Canvas } from "@/components/ai-elements/canvas";
import { Controls } from "@/components/ai-elements/controls";
import { Edge, type OutcomeEdgeData } from "@/components/ai-elements/edge";
import { Node, NodeDescription, NodeHeader, NodeTitle } from "@/components/ai-elements/node";
import { Lock, X } from "@/components/icons";
import { flowOrder, nextSteps, STEP_SIZE, type FlowDefinition, type FlowStep } from "@/lib/app/workflow-graph";
import { layoutFlow } from "@/lib/app/workflow-layout";
import type { Trail } from "@/lib/app/workflow-walk";
import { cn } from "@/lib/utils";

import { KIND_ICON, KIND_WORDS } from "./workflow";

type StepData = { step: FlowStep; changed?: boolean; walked?: "here" | "passed" };
type StepNodeType = FlowNode<StepData, "step">;
type OutcomeEdgeType = FlowEdge<OutcomeEdgeData, "outcome">;

function StepNode({ data, selected }: NodeProps<StepNodeType>) {
  const { step, changed, walked } = data;
  const Icon = KIND_ICON[step.kind];
  return (
    <Node
      handles={{ target: step.kind !== "trigger", source: step.kind !== "end" }}
      data-walked={walked}
      className={cn(
        "h-full w-full transition-[box-shadow,border-color,background-color] motion-reduce:transition-none",
        changed ? "border-brand-500/70 bg-brand-500/5" : "",
        walked === "passed" ? "border-brand-500/50" : "",
        walked === "here" ? "border-brand-500 bg-brand-500/8 ring-2 ring-brand-500/30" : "",
        selected ? "border-brand-500 ring-2 ring-brand-500/30" : "",
      )}
    >
      <NodeHeader>
        <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
          <Icon aria-hidden className={cn("size-3.5", step.kind === "person" ? "text-brand-300" : "")} />
          {KIND_WORDS[step.kind]}
          {walked === "here" ? <span className="ms-auto rounded-md bg-brand-500 px-1.5 text-white">You are here</span> : null}
          {changed ? <span className="ms-auto rounded-md border border-brand-500/40 bg-brand-500/10 px-1.5 text-brand-300">Changed</span> : null}
          {step.fixed ? (
            <span className={cn("inline-flex items-center gap-1 rounded-md border border-border px-1.5", changed ? "" : "ms-auto")}>
              <Lock aria-hidden className="size-3" /> Fixed
            </span>
          ) : null}
        </span>
        <NodeTitle className="line-clamp-1">{step.title}</NodeTitle>
        {step.summary ? <NodeDescription className="line-clamp-2">{step.summary}</NodeDescription> : null}
      </NodeHeader>
    </Node>
  );
}

const nodeTypes = { step: StepNode };
const WALKED_WORDS = { here: "You are here. ", passed: "On this path. ", none: "" } as const;
const walkedOf = (trail: Trail | undefined, id: string): StepData["walked"] => (!trail ? undefined : trail.current === id ? "here" : trail.visited.includes(id) ? "passed" : undefined);
const NONE: readonly string[] = [];
const edgeTypes = { outcome: Edge.Outcome };

const ARIA = {
  "node.a11yDescription.default": "Press Enter to open this step beside the map. Tab moves to the next step.",
  "node.a11yDescription.keyboardDisabled": "Press Enter to open this step beside the map. Tab moves to the next step.",
  "controls.ariaLabel": "Map controls",
  "controls.zoomIn.ariaLabel": "Zoom in",
  "controls.zoomOut.ariaLabel": "Zoom out",
  "controls.fitView.ariaLabel": "Show the whole workflow",
};

export default function WorkflowMap({
  flow,
  label,
  changed = NONE,
  inspect,
  trail,
  side,
}: {
  flow: FlowDefinition;
  label: string;
  /** Steps a draft changes, marked "Changed" in words as well as colour. */
  changed?: readonly string[];
  /** What opens with a step beside the map, by its id. */
  inspect?: Readonly<Partial<Record<string, React.ReactNode>>>;
  /** Preview: the path walked so far. Steps are then read, not opened. */
  trail?: Trail;
  /** Preview: what sits beside the map in place of the open step. */
  side?: React.ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const layout = useMemo(() => layoutFlow(flow), [flow]);
  const ordered = useMemo(() => flowOrder(flow), [flow]);
  const step = ordered.find((entry) => entry.id === selected) ?? null;

  // Nodes in reading order, so Tab follows the workflow rather than the drawing.
  const nodes = useMemo<StepNodeType[]>(
    () =>
      ordered.map((entry) => ({
        id: entry.id,
        type: "step",
        position: layout.steps[entry.id] ?? { x: 0, y: 0 },
        width: STEP_SIZE.width,
        height: STEP_SIZE.height,
        data: { step: entry, changed: changed.includes(entry.id), walked: walkedOf(trail, entry.id) },
        selected: !trail && entry.id === selected,
        draggable: false,
        connectable: false,
        deletable: false,
        ariaLabel: `${WALKED_WORDS[walkedOf(trail, entry.id) ?? "none"]}${changed.includes(entry.id) ? "Changed. " : ""}${KIND_WORDS[entry.kind]}: ${entry.title}.${entry.summary ? ` ${entry.summary}` : ""}`,
      })),
    [ordered, layout, selected, changed, trail],
  );
  const edges = useMemo<OutcomeEdgeType[]>(
    () =>
      layout.links.map((link, index) => {
        const lit = trail ? trail.links.includes(`${link.from}->${link.to}`) : link.from === selected;
        return {
          id: `${link.from}-${link.to}-${index}`,
          type: "outcome",
          source: link.from,
          target: link.to,
          focusable: false,
          deletable: false,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: lit ? "var(--brand)" : "var(--muted-foreground)" },
          data: { points: link.points, label: link.label, lit },
        };
      }),
    [layout, selected, trail],
  );

  // React Flow 13 hands over a changeset, not an array. Only selection matters here: nothing can move or go.
  const onNodesChange = useCallback<OnNodesChange<StepNodeType>>((changes) => {
    for (const change of changes.getByType("select")) {
      if (change.selected) setSelected(change.id);
      else setSelected((current) => (current === change.id ? null : current));
    }
  }, []);

  return (
    <div className="grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_17rem]">
      <section aria-label={label} className="relative h-[min(36rem,75vh)] overflow-hidden rounded-xl border border-border">
        <Canvas<StepNodeType, OutcomeEdgeType>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onPaneClick={() => setSelected(null)}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable
          edgesFocusable={false}
          autoPanOnNodeFocus
          elementsSelectable={!trail}
          fitView
          fitViewOptions={{ padding: 0.12 }}
          minZoom={0.35}
          maxZoom={1.5}
          ariaLabelConfig={ARIA}
        >
          <Controls showInteractive={false} position="bottom-left" />
        </Canvas>
      </section>
      {/* The open step sits beside the map, never over it, so no step is hidden behind it. */}
      {side ? (
        <div className="grid content-start">{side}</div>
      ) : (
        <aside aria-label="Selected step" aria-live="polite" className="grid content-start gap-2 rounded-xl border border-border bg-card p-3 text-sm">
          {step ? <StepDetails step={step} flow={flow} extra={inspect?.[step.id]} onClose={() => setSelected(null)} /> : <p className="text-xs text-muted-foreground">Select a step to see what it does and where it goes next. The list view reads the same steps in order.</p>}
        </aside>
      )}
    </div>
  );
}

function StepDetails({ step, flow, extra, onClose }: { step: FlowStep; flow: FlowDefinition; extra?: React.ReactNode; onClose: () => void }) {
  const next = nextSteps(flow, step.id);
  return (
    <>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-2xs font-medium text-muted-foreground">{KIND_WORDS[step.kind]}</p>
          <p className="font-semibold text-strong">{step.title}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label="Close this step">
          <X aria-hidden className="size-4" />
        </button>
      </div>
      {step.summary ? <p className="text-xs text-strong">{step.summary}</p> : null}
      {step.fixed ? (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>{step.fixed}</span>
        </p>
      ) : null}
      {extra ? <div className="border-t border-border pt-2">{extra}</div> : null}
      {next.length > 0 ? (
        <div className="grid gap-1 border-t border-border pt-2">
          <p className="text-2xs font-medium text-muted-foreground">Next</p>
          <ul className="grid gap-1 text-xs text-strong">
            {next.map((entry) => (
              <li key={entry.step.id}>
                {entry.outcome ? <span className="text-muted-foreground">{entry.outcome}: </span> : null}
                {entry.step.title}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="border-t border-border pt-2 text-xs text-muted-foreground">The workflow ends here.</p>
      )}
    </>
  );
}
