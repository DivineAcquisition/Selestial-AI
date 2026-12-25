"use client";

/**
 * The builder's canvas (docs/workflows/11-builder-canvas.md), on the AI Elements canvas over React Flow. Loaded the
 * first time someone opens the builder on a wide screen, with dagre for the first layout.
 *
 * - Drag a step from the palette and drop it: dropped just under a step, it goes in after that step (on the left or
 *   right way forward of a step that goes two ways); dropped in open space it waits to be joined.
 * - Drag from the dot under a step to the top of another to join them. A way forward leads to one step at a time.
 * - Select a step or a join and press Delete to take it off. Steps marked "Always here" stay.
 * - Drag steps around to arrange them; Tidy up lays them out again.
 */
import { Handle, MarkerType, Position, type Connection, type Edge as FlowEdge, type Node as FlowNode, type NodeProps, type OnEdgesChange, type OnNodesChange, type ReactFlowInstance } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";

import { Canvas } from "@/components/ai-elements/canvas";
import { Controls } from "@/components/ai-elements/controls";
import { KIND_ICON } from "@/components/app/agentic/workflow";
import { Lock } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CATEGORY_WORDS, DRAG_TYPE, itemOf, readingOrder, type BuilderGraph, type BuilderSpec } from "@/lib/app/builder/model";
import type { Point } from "@/lib/app/workflow-graph";
import { layoutFlow } from "@/lib/app/workflow-layout";
import { cn } from "@/lib/utils";


const SIZE = { width: 248, height: 112 } as const;
const GAP = 156;

type StepData = { title: string; summary: string; category: string; kind: keyof typeof KIND_ICON; fixed: boolean; outcomes: readonly string[]; /** The outcomes left to right, by where each leads, so the joins don't cross. */ order: readonly number[]; end: boolean; start: boolean; note?: string; canEdit: boolean };
type StepNode = FlowNode<StepData, "step">;
type JoinEdge = FlowEdge<Record<string, never>>;

const HANDLE = "!size-3 !rounded-full !border-2 !border-card !bg-brand-500";

function Step({ data, selected }: NodeProps<StepNode>) {
  const Icon = KIND_ICON[data.kind];
  return (
    <div className={cn("relative flex h-full w-full flex-col rounded-xl border bg-card shadow-xs transition-shadow motion-reduce:transition-none", selected ? "border-brand-500 ring-2 ring-brand-500/30" : "border-border")}>
      {!data.start ? <Handle type="target" position={Position.Top} isConnectable={data.canEdit} className={HANDLE} /> : null}
      <div className="grid gap-0.5 p-3 pb-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Icon aria-hidden className="size-3.5" />
          {CATEGORY_WORDS[data.category as keyof typeof CATEGORY_WORDS]?.one}
          {data.fixed ? (
            <span className="ms-auto inline-flex items-center gap-1 rounded-md border border-border px-1.5">
              <Lock aria-hidden className="size-3" /> Always here
            </span>
          ) : null}
        </span>
        <span className="line-clamp-1 text-sm font-semibold text-strong">{data.title}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground">{data.note ?? data.summary}</span>
      </div>
      {data.end ? null : data.outcomes.length ? (
        <div className="mt-auto flex justify-between px-3 pb-1 text-[10px] font-medium text-muted-foreground">
          {data.order.map((index, slot) => (
            <span key={data.outcomes[index]} className={slot ? "text-right" : ""}>
              {data.outcomes[index]}
            </span>
          ))}
        </div>
      ) : null}
      {data.end
        ? null
        : data.outcomes.length
          ? data.order.map((index, slot) => <Handle key={data.outcomes[index]} id={`out-${index}`} type="source" position={Position.Bottom} isConnectable={data.canEdit} className={HANDLE} style={{ left: `${((slot + 1) * 100) / (data.outcomes.length + 1)}%` }} />)
          : <Handle id="out-0" type="source" position={Position.Bottom} isConnectable={data.canEdit} className={HANDLE} />}
    </div>
  );
}

const nodeTypes = { step: Step };

const ARIA = {
  "node.a11yDescription.default": "Press Enter to open this step beside the canvas, Delete to take it off. Tab moves to the next step.",
  "node.a11yDescription.keyboardDisabled": "Press Enter to open this step beside the canvas. Tab moves to the next step.",
  "controls.ariaLabel": "Canvas controls",
  "controls.zoomIn.ariaLabel": "Zoom in",
  "controls.zoomOut.ariaLabel": "Zoom out",
  "controls.fitView.ariaLabel": "Show the whole workflow",
};

/** Where every step sits: the saved place, or under the step before it, pushing what follows down. */
function placed(graph: BuilderGraph, stored: Record<string, Point>): Record<string, Point> {
  const out: Record<string, Point> = { ...stored };
  for (const node of graph.nodes) {
    if (out[node.id]) continue;
    const from = graph.edges.find((edge) => edge.to === node.id && out[edge.from]);
    if (from) {
      const above = out[from.from];
      const at = { x: above.x, y: above.y + GAP };
      for (const [id, point] of Object.entries(out)) if (point.y >= at.y - 8 && Math.abs(point.x - at.x) < SIZE.width * 1.5) out[id] = { x: point.x, y: point.y + GAP };
      out[node.id] = at;
    } else {
      const right = Math.max(0, ...Object.values(out).map((point) => point.x)) + SIZE.width + 64;
      out[node.id] = { x: right, y: 0 };
    }
  }
  return out;
}

function laidOut(spec: SpecView, graph: BuilderGraph): Record<string, Point> {
  const flow = {
    steps: graph.nodes.map((node) => {
      const category = itemOf(spec.palette, node.type)?.category;
      return { id: node.id, kind: category === "trigger" ? ("trigger" as const) : category === "end" ? ("end" as const) : ("agent" as const), title: node.id };
    }),
    links: graph.edges.map((edge) => ({ from: edge.from, to: edge.to, ...(edge.outcome ? { outcome: edge.outcome } : {}) })),
  };
  return layoutFlow(flow, SIZE).steps;
}

/** What the canvas reads from a workflow's spec: nothing that depends on its settings. */
type SpecView = Pick<BuilderSpec<unknown>, "label" | "palette" | "describe">;

const edgeId = (edge: { from: string; to: string; outcome?: string }) => `${edge.from}|${edge.outcome ?? ""}|${edge.to}`;

export default function BuilderCanvas({
  spec,
  graph,
  canEdit,
  selected,
  onSelect,
  positions,
  onPositions,
  onAdd,
  onRemove,
  onJoin,
  notes,
}: {
  spec: SpecView;
  graph: BuilderGraph;
  canEdit: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  positions: Record<string, Point> | null;
  onPositions: (next: Record<string, Point>) => void;
  onAdd: (type: string, at: { after: { after: string; outcome?: string } | null; position: Point; layout: Record<string, Point> }) => void;
  onRemove: (id: string) => void;
  onJoin: (from: string, to: string | null, outcome?: string) => void;
  notes: Readonly<Partial<Record<string, string>>>;
}) {
  const flow = useRef<ReactFlowInstance<StepNode, JoinEdge> | null>(null);
  const area = useRef<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  // The first layout is worked out once; after that, steps stay where they were put.
  const [first] = useState(() => positions ?? laidOut(spec, graph));
  const where = useMemo(() => placed(graph, positions ?? first), [graph, positions, first]);
  // A step added or taken off: the whole workflow is brought back into view, unless that would make its steps too
  // small to read. Then the first view starts at the trigger at a readable size, and later the view stays where the
  // person is working. The rest is a scroll or a drag away.
  // The canvas grows with the workflow, so a long one is read by scrolling the page rather than by shrinking it.
  const height = useMemo(() => {
    const ys = Object.values(where).map((point) => point.y);
    const span = ys.length ? Math.max(...ys) - Math.min(...ys) + SIZE.height : 0;
    return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(span * OPENING_ZOOM + 2 * OPENING_MARGIN + 48)));
  }, [where]);
  const ids = graph.nodes.map((node) => node.id).join(" ");
  const shown = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = shown.current;
    const now = ids.split(" ");
    shown.current = new Set(now);
    // The step just added, if any, so the view can follow it.
    const added = before ? (now.find((id) => !before.has(id)) ?? null) : null;
    const frame = requestAnimationFrame(() => void showWorkflow(flow.current, area.current, before === null, added));
    return () => cancelAnimationFrame(frame);
  }, [ids]);

  const nodes = useMemo<StepNode[]>(
    () =>
      readingOrder(graph, spec.palette).map((node) => {
        const item = itemOf(spec.palette, node.type);
        const words = spec.describe(graph, node);
        const outcomes = item?.outcomes ?? [];
        const at = where[node.id] ?? { x: 0, y: 0 };
        // Each way forward sits over the side its step is on; one not joined yet keeps its own place.
        const across = (index: number) => {
          const next = graph.edges.find((edge) => edge.from === node.id && edge.outcome === outcomes[index]);
          const there = next ? where[next.to] : undefined;
          return there ? there.x : at.x + (index - (outcomes.length - 1) / 2) * SIZE.width;
        };
        const order = outcomes.map((_, index) => index).sort((a, b) => across(a) - across(b) || a - b);
        return {
          id: node.id,
          type: "step",
          position: where[node.id] ?? { x: 0, y: 0 },
          width: SIZE.width,
          height: SIZE.height,
          selected: node.id === selected,
          draggable: canEdit,
          connectable: canEdit,
          deletable: canEdit && !item?.fixed,
          ariaLabel: `${item ? CATEGORY_WORDS[item.category].one : "Step"}: ${words.title}. ${words.summary}`,
          data: { title: words.title, summary: words.summary, category: item?.category ?? "action", kind: item?.kind ?? "agent", fixed: Boolean(item?.fixed), outcomes, order, end: item?.category === "end", start: item?.category === "trigger", note: notes[node.type], canEdit },
        };
      }),
    [graph, spec, where, selected, canEdit, notes],
  );
  const edges = useMemo<JoinEdge[]>(
    () =>
      graph.edges.map((edge) => {
        const source = graph.nodes.find((node) => node.id === edge.from);
        const ways = source ? (itemOf(spec.palette, source.type)?.outcomes ?? []) : [];
        const index = edge.outcome ? Math.max(0, ways.indexOf(edge.outcome)) : 0;
        return {
          id: edgeId(edge),
          source: edge.from,
          target: edge.to,
          sourceHandle: `out-${index}`,
          type: "smoothstep",
          label: edge.outcome,
          deletable: canEdit,
          focusable: canEdit,
          ariaLabel: `From ${source ? spec.describe(graph, source).title : edge.from}${edge.outcome ? `, when ${edge.outcome},` : ""} to ${spec.describe(graph, graph.nodes.find((node) => node.id === edge.to) ?? { id: edge.to, type: "", config: {} }).title}`,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: "var(--muted-foreground)" },
          labelBgPadding: [6, 2] as [number, number],
          labelBgBorderRadius: 6,
          labelStyle: { fontSize: 11, fill: "var(--foreground)" },
          labelBgStyle: { fill: "var(--card)" },
        };
      }),
    [graph, spec, canEdit],
  );

  const onNodesChange = useCallback<OnNodesChange<StepNode>>(
    (changes) => {
      const moved = changes.getByType("position").filter((change) => change.position);
      if (moved.length) {
        const next = { ...where };
        for (const change of moved) next[change.id] = change.position!;
        onPositions(next);
      }
      for (const change of changes.getByType("select")) {
        if (change.selected) onSelect(change.id);
      }
      for (const change of changes.getByType("remove")) onRemove(change.id);
    },
    [where, onPositions, onSelect, onRemove],
  );
  const onEdgesChange = useCallback<OnEdgesChange<JoinEdge>>(
    (changes) => {
      for (const change of changes.getByType("remove")) {
        const edge = graph.edges.find((one) => edgeId(one) === change.id);
        if (edge) onJoin(edge.from, null, edge.outcome);
      }
    },
    [graph, onJoin],
  );
  const onConnect = useCallback(
    (connection: Connection) => {
      const source = graph.nodes.find((node) => node.id === connection.source);
      const ways = source ? (itemOf(spec.palette, source.type)?.outcomes ?? []) : [];
      const index = Number((connection.sourceHandle ?? "out-0").replace("out-", ""));
      onJoin(connection.source, connection.target, ways[index]);
    },
    [graph, spec, onJoin],
  );

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setOver(false);
    const type = event.dataTransfer.getData(DRAG_TYPE);
    if (!type || !flow.current || !canEdit) return;
    event.preventDefault();
    const point = flow.current.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const position = { x: point.x - SIZE.width / 2, y: point.y - 24 };
    // Dropped just under a step: it goes in after it. On a step that goes two ways, the side it lands on picks the way.
    const above = graph.nodes
      .map((node) => ({ node, at: where[node.id] }))
      .filter(({ node, at }) => at && itemOf(spec.palette, node.type)?.category !== "end" && point.y > at.y + SIZE.height / 2 && point.y - (at.y + SIZE.height) < GAP * 1.4 && Math.abs(point.x - (at.x + SIZE.width / 2)) < SIZE.width)
      .sort((a, b) => b.at.y - a.at.y)[0];
    let after: { after: string; outcome?: string } | null = null;
    if (above) {
      const ways = itemOf(spec.palette, above.node.type)?.outcomes ?? [];
      after = { after: above.node.id, ...(ways.length ? { outcome: point.x < above.at.x + SIZE.width / 2 ? ways[0] : ways[ways.length - 1] } : {}) };
    }
    // Going in between steps, it makes room: what follows moves down a step.
    const layout = { ...where };
    if (after) for (const [id, at] of Object.entries(layout)) if (at.y >= position.y - 8 && Math.abs(at.x - position.x) < SIZE.width * 1.5) layout[id] = { x: at.x, y: at.y + GAP };
    onAdd(type, { after, position, layout });
  };

  return (
    <div className="grid gap-2">
      <section
        ref={area}
        aria-label={`${spec.label}, as a canvas`}
        data-testid="builder-canvas"
        onDragOver={(event) => {
          if (!canEdit || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        style={{ height, maxHeight: "calc(100dvh - 8rem)" }}
        className={cn("relative overflow-hidden rounded-xl border", over ? "border-brand-500 ring-2 ring-brand-500/30" : "border-border")}
      >
        <Canvas<StepNode, JoinEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={(instance) => {
            flow.current = instance;
            void showWorkflow(instance, area.current, true, null);
          }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onPaneClick={() => onSelect(null)}
          nodesDraggable={canEdit}
          nodesConnectable={canEdit}
          nodesFocusable
          edgesFocusable={canEdit}
          elementsSelectable
          deleteKeyCode={canEdit ? ["Delete", "Backspace"] : null}
          autoPanOnNodeFocus
          fitView={false}
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.3}
          maxZoom={1.5}
          ariaLabelConfig={ARIA}
        >
          <Controls showInteractive={false} position="bottom-left" />
        </Canvas>
      </section>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>Drag from the dot under a step to the top of another to join them. Select a step or a join and press Delete to take it off.</span>
        <Button size="xs" variant="ghost" className="ms-auto" onClick={() => onPositions(laidOut(spec, graph))}>
          Tidy up
        </Button>
      </div>
    </div>
  );
}
/** The smallest zoom at which a step's words can still be read. */
const READABLE_ZOOM = 0.5;
/** When the whole workflow won't fit readably, the zoom it opens at, and the room above the trigger. */
const OPENING_ZOOM = 0.8;
const OPENING_MARGIN = 24;
/** The canvas's height in pixels: 34rem at least, and no taller than a large screen (and never taller than the window, so
 * a step can always be dragged to any part of it). */
const MIN_HEIGHT = 544;
const MAX_HEIGHT = 1400;

async function showWorkflow(instance: ReactFlowInstance<StepNode, JoinEdge> | null, area: HTMLElement | null, opening: boolean, added: string | null, tries = 30): Promise<void> {
  if (!instance) return;
  // Steps are sized after their first paint; until then there is nothing to fit.
  if (instance.getNodes().some((node) => !instance.getInternalNode(node.id)?.measured.width)) {
    if (tries > 0) requestAnimationFrame(() => void showWorkflow(instance, area, opening, added, tries - 1));
    return;
  }
  const before = instance.getViewport();
  await instance.fitView({ padding: 0.15 });
  if (instance.getZoom() >= READABLE_ZOOM) return;
  if (!opening) {
    // Later edits keep the person's zoom; a step just added is brought to the middle of the view.
    await instance.setViewport(before);
    const step = added ? instance.getInternalNode(added) : undefined;
    if (step) {
      const { x, y } = step.internals.positionAbsolute;
      await instance.setCenter(x + (step.measured.width ?? 0) / 2, y + (step.measured.height ?? 0) / 2, { zoom: before.zoom });
    }
    return;
  }
  // The opening view: the trigger at the top, the steps centred across, at a size that can be read.
  const bounds = instance.getNodesBounds(instance.getNodes());
  const height = area?.clientHeight ?? 0;
  await instance.setCenter(bounds.x + bounds.width / 2, bounds.y - OPENING_MARGIN + height / 2 / OPENING_ZOOM, { zoom: OPENING_ZOOM });
}

