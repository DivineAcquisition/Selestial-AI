"use client";

/**
 * The workflow drawn as steps and lines (docs/workflows/16-workspace-build.md, "The editor"), on the AI Elements
 * canvas over React Flow. Loaded the first time someone opens a workflow on a wide screen.
 *
 * - The + on a line or under an open way out adds a step there. A step can also be dragged in from the drawer.
 * - Drag from the dot under a step to another to join them. Select a line and press Delete to undo a join.
 * - Drag steps to arrange them. That is kept, and changes nothing about what runs. Tidy up lays it out again.
 */
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Handle, MarkerType, Position, type Connection, type Edge as FlowEdge, type EdgeProps, type Node as FlowNode, type NodeProps, type OnEdgesChange, type OnNodesChange, type ReactFlowInstance } from "@xyflow/react";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent } from "react";

import { Canvas } from "@/components/ai-elements/canvas";
import { Controls } from "@/components/ai-elements/controls";
import { AlertTriangle, Split, CheckCircle2, ChevronDown, ChevronUpIcon, CircleDot, Clock, Lock, MessageSquareText, Plus, Sparkles, User, Zap } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { foldCount, foldedAway, linesOf, NODE, openEnds, placesFor, recordOf, TRIGGER } from "@/lib/app/studio/canvas";
import { cn } from "@/lib/utils";

import { triggerOf } from "../../../../../convex/lib/workflows/custom/catalog";
import { groupWords, stepWords } from "../../../../../convex/lib/workflows/custom/describe";
import { exitsOf, stepById, type Definition, type Layout } from "../../../../../convex/lib/workflows/custom/types";
import { iconOf, STEP_DRAG, type RunPath, type Spot, type StepIcon, type StepMark } from "./drag";

const STEP_ICON = { trigger: Zap, message: MessageSquareText, wait: Clock, branch: Split, person: User, agent: Sparkles, end: CheckCircle2 } as const;
/** The chip's shape and fill say what kind of step it is before its words are read: what starts it is solid, a choice is a cut corner, a person is outlined. */
const STEP_CHIP: Record<StepIcon, string> = {
  trigger: "rounded-full bg-brand-500 text-white",
  message: "rounded-lg bg-brand-subtle text-brand-500 dark:text-brand-300",
  agent: "rounded-full bg-brand-subtle text-brand-500 dark:text-brand-300",
  branch: "rounded-sm rounded-tr-2xl rounded-bl-2xl bg-info/12 text-info-foreground",
  person: "rounded-full border-2 border-strong/70 text-strong",
  wait: "rounded-lg bg-muted text-strong",
  end: "rounded-lg bg-muted text-muted-foreground",
};

type Way = { key: string; label: string; open: boolean; across: number };
type CardData = {
  icon: StepIcon;
  eyebrow: string;
  title: string;
  detail: string;
  ways: Way[];
  mark: StepMark | null;
  locked: boolean;
  changed: boolean;
  canEdit: boolean;
  start: boolean;
  /** Where a test or a real run has been, and is. */
  run: "been" | "here" | "not" | null;
  folds: number;
  folded: boolean;
};
type CardNode = FlowNode<CardData, "card">;
type LineData = { label: string; exit: string; canEdit: boolean; lit: boolean; dim: boolean };
type LineEdge = FlowEdge<LineData, "line">;

const Actions = createContext<{ add: (spot: Spot, anchor: HTMLElement) => void; fold: (id: string) => void }>({ add: () => undefined, fold: () => undefined });
const HANDLE = "!size-2.5 !rounded-full !border-2 !border-card !bg-brand-400 transition-transform hover:!scale-150";

function AddButton({ spot, label, className }: { spot: Spot; label: string; className?: string }) {
  const { add } = useContext(Actions);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        add(spot, event.currentTarget);
      }}
      className={cn("nodrag nopan inline-grid size-5.5 cursor-pointer place-items-center rounded-full border border-brand-soft bg-card text-brand-500 dark:text-brand-300 shadow-sm transition-colors hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", className)}
    >
      <Plus aria-hidden className="size-3" />
    </button>
  );
}

const Card = memo(function Card({ id, data, selected }: NodeProps<CardNode>) {
  const { fold } = useContext(Actions);
  const Icon = STEP_ICON[data.icon];
  return (
    <div
      className={cn(
        "relative flex size-full gap-2.5 rounded-xl border bg-card px-3 py-2.5 shadow-[0_1px_2px_rgba(33,26,53,0.06)] transition-[border-color,box-shadow,opacity]",
        data.run === "here" ? "border-brand-500 ring-4 ring-brand-500/20" : selected ? "border-brand-500 ring-3 ring-brand-500/15" : data.mark?.tone === "problem" ? "border-destructive/50" : data.changed ? "border-brand-400" : "border-border hover:border-brand-soft",
        data.run === "not" && "opacity-45",
        data.start && "bg-brand-subtle",
      )}
    >
      {data.start ? null : <Handle type="target" position={Position.Top} isConnectable={data.canEdit} className={HANDLE} />}
      <span aria-hidden data-step-kind={data.icon} className={cn("mt-0.5 grid size-8 shrink-0 place-items-center", STEP_CHIP[data.icon])}>
        <Icon className="size-4" />
      </span>
      <span className="grid min-w-0 flex-1 content-start gap-px">
        <span className="flex items-center gap-1 text-[11px] leading-4 text-muted-foreground">
          <span className="truncate">{data.eyebrow}</span>
          {data.locked ? <Lock aria-hidden className="size-3 shrink-0" /> : null}
          {data.changed ? <span className="ms-auto shrink-0 rounded bg-brand-subtle px-1 font-medium text-brand-600">Changed</span> : null}
          {data.run === "been" ? <CheckCircle2 aria-hidden className="ms-auto size-3.5 shrink-0 text-success" /> : data.run === "here" ? <CircleDot aria-hidden className="ms-auto size-3.5 shrink-0 text-brand-500 dark:text-brand-300" /> : null}
        </span>
        <span className="truncate text-[13px] leading-5 font-semibold text-strong">{data.title}</span>
        <span className={cn("line-clamp-2 text-xs leading-4", data.mark?.tone === "problem" ? "text-destructive-foreground" : data.mark ? "text-warning-foreground" : "text-muted-foreground")}>
          {data.mark ? <AlertTriangle aria-hidden className="me-1 inline size-3 align-[-1px]" /> : null}
          {data.mark?.words ?? data.detail}
        </span>
      </span>
      {data.folds ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            fold(id);
          }}
          aria-expanded={!data.folded}
          aria-label={data.folded ? `Show the ${data.folds} steps under “${data.title}”` : `Fold away the ${data.folds} steps under “${data.title}”`}
          className="nodrag nopan absolute top-full right-3 z-10 inline-flex h-5 -translate-y-1/2 cursor-pointer items-center gap-0.5 rounded-full border border-border bg-card px-1.5 text-[11px] font-medium text-muted-foreground hover:border-brand-soft hover:text-brand-500 dark:hover:text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          {data.folded ? `${data.folds} hidden` : null}
          {data.folded ? <ChevronDown aria-hidden className="size-3" /> : <ChevronUpIcon aria-hidden className="size-3" />}
        </button>
      ) : null}
      {data.folded
        ? null
        : data.ways.map((way) => (
            <span key={way.key} className="contents">
              <Handle id={way.key} type="source" position={Position.Bottom} isConnectable={data.canEdit} className={HANDLE} style={{ left: `${way.across * 100}%` }} />
              {way.open && data.canEdit ? (
                <span className="absolute top-full flex -translate-x-1/2 flex-col items-center" style={{ left: `${way.across * 100}%` }}>
                  <span aria-hidden className="h-4 border-l border-dashed border-brand-500/40" />
                  {way.label ? <span className="mb-1 rounded-full bg-muted px-1.5 text-[11px] leading-4 whitespace-nowrap text-muted-foreground">{way.label}</span> : null}
                  <AddButton spot={{ from: id, exit: way.key }} label={`Add a step after “${data.title}”${way.label ? `, when ${way.label.toLowerCase()}` : ""}`} />
                </span>
              ) : null}
            </span>
          ))}
    </div>
  );
});

const LineView = memo(function LineView({ id, source, sourceX, sourceY, targetX, targetY, data, markerEnd, selected }: EdgeProps<LineEdge>) {
  const [path, x, y] = getSmoothStepPath({ sourceX, sourceY, sourcePosition: Position.Bottom, targetX, targetY, targetPosition: Position.Top, borderRadius: 10 });
  const at = (left: number, top: number) => ({ transform: `translate(-50%, -50%) translate(${left}px, ${top}px)` });
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18} style={{ stroke: selected || data?.lit ? "var(--color-brand-500)" : "color-mix(in srgb, var(--muted-foreground) 45%, transparent)", strokeWidth: selected || data?.lit ? 2 : 1.5, opacity: data?.dim ? 0.4 : 1 }} />
      <EdgeLabelRenderer>
        {data?.label ? (
          <span className={cn("nodrag nopan pointer-events-none absolute rounded-full border bg-card px-1.5 text-[11px] leading-4 whitespace-nowrap", data.lit ? "border-brand-500 font-medium text-brand-600" : "border-border text-muted-foreground")} style={at(sourceX, sourceY + 15)}>
            {data.label}
          </span>
        ) : null}
        {data?.canEdit ? (
          <span className="absolute" style={{ ...at(x, y), pointerEvents: "all" }}>
            <AddButton spot={{ from: source, exit: data.exit }} label={`Add a step here${data.label ? `, on “${data.label}”` : ""}`} />
          </span>
        ) : null}
      </EdgeLabelRenderer>
    </>
  );
});

const nodeTypes = { card: Card };
const edgeTypes = { line: LineView };
const ARIA = {
  "node.a11yDescription.default": "Press Enter to open this step's settings, Delete to take it out, or the arrow keys to move it. Tab goes to the next step.",
  "node.a11yDescription.keyboardDisabled": "Press Enter to open this step's settings. Tab goes to the next step.",
  "edge.a11yDescription.default": "Press Enter to select this connection, then Delete to remove it.",
  "controls.ariaLabel": "Canvas controls",
  "controls.zoomIn.ariaLabel": "Zoom in",
  "controls.zoomOut.ariaLabel": "Zoom out",
  "controls.fitView.ariaLabel": "Show the whole workflow",
};

export default function StudioCanvas({
  definition: def,
  layout,
  canEdit,
  selected,
  onSelect,
  onLayout,
  onAdd,
  onDropItem,
  onRemove,
  onConnect,
  marks = NO_MARKS,
  locked = NONE,
  changed = NONE,
  run = null,
  label,
}: {
  definition: Definition;
  layout: Layout;
  canEdit: boolean;
  selected: readonly string[];
  onSelect: (ids: string[]) => void;
  onLayout: (next: Layout) => void;
  onAdd: (spot: Spot, anchor: HTMLElement) => void;
  onDropItem: (key: string, spot: Spot) => void;
  onRemove: (ids: string[]) => void;
  onConnect: (from: string, exit: string, to: string | null) => void;
  marks?: ReadonlyMap<string, StepMark>;
  locked?: readonly string[];
  changed?: readonly string[];
  run?: RunPath | null;
  label: string;
}) {
  const flow = useRef<ReactFlowInstance<CardNode, LineEdge> | null>(null);
  const area = useRef<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const where = useMemo(() => placesFor(def, layout), [def, layout]);
  const away = useMemo(() => foldedAway(def, layout.collapsed), [def, layout.collapsed]);
  const record = recordOf(def);

  const nodes = useMemo<CardNode[]>(() => {
    const open = openEnds(def);
    const chosen = new Set(selected);
    const base = (id: string) => ({ id, type: "card" as const, position: where[id] ?? { x: 0, y: 0 }, width: NODE.width, height: NODE.height, selected: chosen.has(id), draggable: canEdit, connectable: canEdit });
    const runOf = (id: string): CardData["run"] => (!run ? null : run.here === id ? "here" : run.been.has(id) ? "been" : "not");
    const markOf = (id: string) => marks.get(id) ?? null;
    const trigger = triggerOf(def.trigger.key);
    const words = trigger ? { title: trigger.label, detail: def.trigger.only?.conditions.length ? groupWords(def.trigger.only, trigger.record, "Only when ") : trigger.detail } : { title: "Choose what starts it", detail: "Nothing starts this workflow yet" };
    const first: CardNode = {
      ...base(TRIGGER),
      deletable: false,
      ariaLabel: `Starts when: ${words.title}. ${markOf(TRIGGER)?.words ?? words.detail}`,
      data: { icon: "trigger", eyebrow: "Starts when", ...words, ways: trigger ? [{ key: "start", label: "", open: open.some((one) => one.from === TRIGGER), across: 0.5 }] : [], mark: markOf(TRIGGER), locked: false, changed: false, canEdit, start: true, run: run ? "been" : null, folds: 0, folded: false },
    };
    return [
      first,
      ...def.steps.filter((step) => !away.has(step.id)).map((step): CardNode => {
        const said = record ? stepWords(step, record) : { title: step.title ?? step.id, detail: "", owner: "" };
        const exits = exitsOf(step);
        // Each way out sits over the side its step is on, so lines don't cross; one that leads nowhere keeps its place.
        const at = where[step.id] ?? { x: 0, y: 0 };
        const order = exits.map((exit, index) => ({ key: exit.key, x: exit.to && where[exit.to] ? where[exit.to].x : at.x + (index - (exits.length - 1) / 2) * NODE.width, index })).sort((a, b) => a.x - b.x || a.index - b.index);
        const folds = exits.length > 1 ? foldCount(def, step.id) : 0;
        const folded = folds > 0 && layout.collapsed.includes(step.id);
        const isLocked = locked.includes(step.id);
        return {
          ...base(step.id),
          deletable: canEdit,
          ariaLabel: `${said.owner}: ${said.title}. ${markOf(step.id)?.words ?? said.detail}${isLocked ? ". Locked" : ""}`,
          data: {
            icon: iconOf(step),
            eyebrow: said.owner,
            title: said.title,
            detail: said.detail,
            ways: exits.map((exit) => ({ key: exit.key, label: exit.label, open: open.some((one) => one.from === step.id && one.exit === exit.key), across: (order.findIndex((one) => one.key === exit.key) + 1) / (exits.length + 1) })),
            mark: markOf(step.id),
            locked: isLocked,
            changed: changed.includes(step.id),
            canEdit,
            start: false,
            run: runOf(step.id),
            folds,
            folded,
          },
        };
      }),
    ];
  }, [def, record, where, away, layout.collapsed, selected, canEdit, marks, locked, changed, run]);

  const edges = useMemo<LineEdge[]>(
    () =>
      linesOf(def)
        .filter((one) => !away.has(one.from) && !away.has(one.to) && !(layout.collapsed.includes(one.from) && exitsOf(stepById(def, one.from)!).length > 1))
        .map((one) => {
          const lit = Boolean(run?.lines.has(one.id));
          const name = (id: string) => (id === TRIGGER ? "the start" : `“${record ? stepWords(stepById(def, id)!, record).title : id}”`);
          return {
            id: one.id,
            source: one.from,
            target: one.to,
            sourceHandle: one.exit,
            type: "line" as const,
            selected: line === one.id,
            deletable: canEdit,
            focusable: canEdit,
            ariaLabel: `From ${name(one.from)}${one.label ? `, when ${one.label.toLowerCase()},` : ""} to ${name(one.to)}`,
            markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: lit || line === one.id ? "var(--color-brand-500)" : "var(--muted-foreground)" },
            data: { label: one.label, exit: one.exit, canEdit, lit, dim: Boolean(run) && !lit },
          };
        }),
    [def, record, away, layout.collapsed, canEdit, run, line],
  );

  // The first look fits the whole workflow when it stays readable, or starts at the top at a readable size. Later the
  // view stays where the person is working and only follows a step they just added.
  const ids = nodes.map((node) => node.id).join(" ");
  const shown = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = shown.current;
    const now = ids.split(" ");
    shown.current = new Set(now);
    const added = before ? now.filter((id) => !before.has(id)) : [];
    const frame = requestAnimationFrame(() => void look(flow.current, area.current, before === null, added));
    return () => cancelAnimationFrame(frame);
  }, [ids]);
  // The step a test or a run is on comes into view.
  const here = run?.here ?? null;
  useEffect(() => {
    if (here) void bringIn(flow.current, area.current, here);
  }, [here]);

  const onNodesChange = useCallback<OnNodesChange<CardNode>>(
    (changes) => {
      const moved = changes.getByType("position").filter((change) => change.position);
      if (moved.length) onLayout({ ...layout, positions: { ...where, ...Object.fromEntries(moved.map((change) => [change.id, { x: Math.round(change.position!.x), y: Math.round(change.position!.y) }])) } });
      const picks = [...changes.getByType("select")];
      if (picks.length) {
        const next = new Set(selected);
        for (const pick of picks) if (pick.selected) next.add(pick.id);
          else next.delete(pick.id);
        onSelect([...next]);
      }
      const gone = [...changes.getByType("remove")].map((change) => change.id);
      if (gone.length) onRemove(gone);
    },
    [layout, where, selected, onLayout, onSelect, onRemove],
  );
  const onEdgesChange = useCallback<OnEdgesChange<LineEdge>>(
    (changes) => {
      for (const change of changes.getByType("select")) setLine(change.selected ? change.id : null);
      for (const change of changes.getByType("remove")) {
        const gone = linesOf(def).find((one) => one.id === change.id);
        // Taking a step out joins what was around it by itself, so only a connection removed on its own counts.
        if (gone && change.id === line) onConnect(gone.from, gone.exit, null);
      }
    },
    [def, line, onConnect],
  );
  const connect = useCallback((connection: Connection) => connection.source !== connection.target && onConnect(connection.source, connection.sourceHandle ?? "next", connection.target), [onConnect]);

  const onDrop = (event: DragEvent<HTMLElement>) => {
    setOver(false);
    const key = event.dataTransfer.getData(STEP_DRAG);
    if (!key || !flow.current || !canEdit) return;
    event.preventDefault();
    const point = flow.current.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    // Dropped on a + or just under a way out: it goes in there. Anywhere else it waits to be joined.
    const near = linesOf(def)
      .filter((one) => !away.has(one.from) && !away.has(one.to))
      .map((one) => ({ from: one.from, exit: one.exit, x: ((where[one.from]?.x ?? 0) + (where[one.to]?.x ?? 0) + NODE.width) / 2, y: ((where[one.from]?.y ?? 0) + NODE.height + (where[one.to]?.y ?? 0)) / 2 }))
      .concat(openEnds(def).filter((one) => !away.has(one.from)).map((one) => ({ from: one.from, exit: one.exit, x: (where[one.from]?.x ?? 0) + NODE.width / 2, y: (where[one.from]?.y ?? 0) + NODE.height + 36 })))
      .map((one) => ({ ...one, far: Math.hypot(one.x - point.x, one.y - point.y) }))
      .sort((a, b) => a.far - b.far)[0];
    onDropItem(key, near && near.far < 96 ? { from: near.from, exit: near.exit } : { at: { x: Math.round(point.x - NODE.width / 2), y: Math.round(point.y - 24) } });
  };

  const actions = useMemo(
    () => ({ add: onAdd, fold: (id: string) => onLayout({ ...layout, collapsed: layout.collapsed.includes(id) ? layout.collapsed.filter((one) => one !== id) : [...layout.collapsed, id] }) }),
    [onAdd, onLayout, layout],
  );
  const moved = Object.keys(layout.positions).length > 0;

  return (
    <Actions.Provider value={actions}>
      <section
        ref={area}
        aria-label={label}
        data-testid="studio-canvas"
        onDragOver={(event) => {
          if (!canEdit || !event.dataTransfer.types.includes(STEP_DRAG)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn("relative size-full overflow-hidden", over && "ring-2 ring-brand-500/40 ring-inset")}
      >
        <Canvas<CardNode, LineEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onInit={(instance) => {
            flow.current = instance;
            void look(instance, area.current, true, []);
          }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={connect}
          isValidConnection={(connection) => connection.source !== connection.target && connection.target !== TRIGGER}
          onPaneClick={() => {
            setLine(null);
            onSelect([]);
          }}
          nodesDraggable={canEdit}
          nodesConnectable={canEdit}
          nodesFocusable
          edgesFocusable={canEdit}
          elementsSelectable
          deleteKeyCode={canEdit ? ["Delete", "Backspace"] : null}
          autoPanOnNodeFocus
          panOnScroll
          preventScrolling
          fitView={false}
          fitViewOptions={FIT}
          attributionPosition="bottom-right"
          minZoom={0.25}
          maxZoom={1.6}
          ariaLabelConfig={ARIA}
        >
          <Controls showInteractive={false} position="bottom-left" />
        </Canvas>
        {canEdit && moved ? (
          <Button size="xs" variant="outline" className="absolute top-3 right-3" onClick={() => onLayout({ ...layout, positions: {} })}>
            Tidy up
          </Button>
        ) : null}
      </section>
    </Actions.Provider>
  );
}
const NO_MARKS: ReadonlyMap<string, StepMark> = new Map();
const NONE: readonly string[] = [];

/** The smallest zoom at which a step's words can still be read, and the one a long workflow opens at. */
const READABLE = 0.6;
/** In pixels. The bottom leaves room for the bar that asks Selestial. */
const FIT = { padding: { x: 32, top: 40, bottom: 104 }, maxZoom: 1 };
const OPENS_AT = 0.9;

async function ready(flow: ReactFlowInstance<CardNode, LineEdge>): Promise<boolean> {
  for (let tries = 0; tries < 30; tries += 1) {
    if (flow.getNodes().every((node) => flow.getInternalNode(node.id)?.measured.width)) return true;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  return false;
}

async function look(flow: ReactFlowInstance<CardNode, LineEdge> | null, area: HTMLElement | null, opening: boolean, added: readonly string[]): Promise<void> {
  if (!flow || !(await ready(flow))) return;
  if (!opening) {
    if (added.length === 1) await bringIn(flow, area, added[0]);
    return;
  }
  await flow.fitView(FIT);
  if (flow.getZoom() >= READABLE) return;
  const bounds = flow.getNodesBounds(flow.getNodes());
  await flow.setCenter(bounds.x + bounds.width / 2, bounds.y - 32 + (area?.clientHeight ?? 0) / 2 / OPENS_AT, { zoom: OPENS_AT });
}

/** Moves the view only when the step isn't already in it. */
async function bringIn(flow: ReactFlowInstance<CardNode, LineEdge> | null, area: HTMLElement | null, id: string): Promise<void> {
  if (!flow || !area || !(await ready(flow))) return;
  const node = flow.getInternalNode(id);
  if (!node) return;
  const { x, y } = node.internals.positionAbsolute;
  const view = flow.getViewport();
  const [left, top] = [x * view.zoom + view.x, y * view.zoom + view.y];
  const inside = left > 16 && top > 16 && left + NODE.width * view.zoom < area.clientWidth - 16 && top + (NODE.height + 60) * view.zoom < area.clientHeight - 16;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!inside) await flow.setCenter(x + NODE.width / 2, y + NODE.height / 2, { zoom: view.zoom, duration: still ? 0 : 250 });
}
