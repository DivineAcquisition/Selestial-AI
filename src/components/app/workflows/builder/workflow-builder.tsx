"use client";

/**
 * The workflow builder (docs/workflows/11-builder-canvas.md): the agent's palette (Triggers, Actions, Comms, Timing,
 * Endings), a canvas to drag steps onto and join together, and the selected step's settings beside it. The Outline
 * shows the same steps as a list, for a phone, a keyboard or a screen reader: every edit the canvas makes, the
 * Outline makes without dragging.
 *
 * The builder only edits a graph. Each workflow's spec (src/lib/app/builder) turns it into the settings the agent
 * already runs, and says in words what the agent can't run. Nothing here saves, sends or runs anything.
 */
import { lazy, Suspense, useState, type ReactNode } from "react";

import { LayoutToggle } from "@/components/app/agentic/list-toolbar";
import { KIND_ICON } from "@/components/app/agentic/workflow";
import { Lock, Trash } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { addNode, cannotAdd, CATEGORY_ORDER, CATEGORY_WORDS, connect, DRAG_TYPE, disconnect, freshId, itemOf, nextOf, readingOrder, removeNode, updateConfig, type BuilderGraph, type BuilderNode, type BuilderSpec, type Config, type PaletteItem } from "@/lib/app/builder/model";
import type { Point } from "@/lib/app/workflow-graph";
import { cn } from "@/lib/utils";

const BuilderCanvas = lazy(() => import("./builder-canvas"));

export type BuilderProps<V> = {
  spec: BuilderSpec<V>;
  graph: BuilderGraph;
  onChange: (graph: BuilderGraph) => void;
  canEdit: boolean;
  /** A step's own settings, shown when it is selected and in the Outline. */
  fields: (node: BuilderNode, set: (patch: Config) => void, words: { title: string; summary: string }) => ReactNode;
  /** A line shown with every step of a type: "Waits for your approval: Follow up is set to Ask first." */
  notes?: Readonly<Partial<Record<string, string>>>;
  /** What the agent can't run in this drawing, in words. Empty when it compiles. */
  problems: readonly string[];
};

type View = "canvas" | "outline";

export function WorkflowBuilder<V>({ spec, graph, onChange, canEdit, fields, notes = {}, problems }: BuilderProps<V>) {
  const [view, setView] = useState<View>("canvas");
  const [selected, setSelected] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, Point> | null>(null);
  const [said, setSaid] = useState("");
  const node = graph.nodes.find((one) => one.id === selected) ?? null;

  /** Adds a step: where the palette puts it, or after a given step. A drop on the canvas gives its place too. */
  const add = (type: string, at?: { after: { after: string; outcome?: string } | null; position: Point; layout: Record<string, Point> }) => {
    const item = itemOf(spec.palette, type);
    if (!item || cannotAdd(graph, spec.palette, type)) return;
    const id = freshId(graph, type);
    const next = addNode(graph, spec.palette, { id, type, config: { ...item.defaults } }, at ? at.after : spec.placement(graph, type));
    if (at) setPositions({ ...at.layout, [id]: at.position });
    onChange(next);
    setSelected(id);
    const joined = next.edges.some((edge) => edge.to === id);
    setSaid(`Added “${spec.describe(next, next.nodes.find((one) => one.id === id)!).title}”${joined ? "" : ". It isn’t joined yet"}.`);
  };
  const remove = (id: string) => {
    const gone = graph.nodes.find((one) => one.id === id);
    if (!gone || itemOf(spec.palette, gone.type)?.fixed) return;
    const title = spec.describe(graph, gone).title;
    onChange(removeNode(graph, id));
    setSelected(null);
    setSaid(`Took “${title}” off.`);
  };
  const join = (from: string, to: string | null, outcome?: string) => {
    if (to === null) return onChange(disconnect(graph, from, outcome));
    const next = connect(graph, spec.palette, from, to, outcome);
    if (typeof next === "string") setSaid(next);
    else onChange(next);
  };
  const set = (id: string) => (patch: Config) => onChange(updateConfig(graph, id, patch));

  const step = (one: BuilderNode, place: "inspector" | "outline") => <StepEditor key={one.id} spec={spec} graph={graph} node={one} place={place} canEdit={canEdit} note={notes[one.type]} fields={fields(one, set(one.id), spec.describe(graph, one))} onRemove={() => remove(one.id)} onJoin={join} onClose={() => setSelected(null)} />;

  return (
    <section aria-label={`${spec.label} builder`} className="@container grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-strong">Builder</p>
        <div className="hidden @3xl:block">
          <LayoutToggle
            label={`Show the ${spec.label.toLowerCase()} builder as`}
            value={view}
            onChange={setView}
            options={[
              { id: "canvas", label: "Canvas" },
              { id: "outline", label: "Outline" },
            ]}
          />
        </div>
      </div>
      <div className={cn("grid gap-3", view === "canvas" ? "@3xl:grid-cols-[12.5rem_minmax(0,1fr)] @6xl:grid-cols-[12.5rem_minmax(0,1fr)_18rem]" : "@3xl:grid-cols-[12.5rem_minmax(0,1fr)]")}>
        <Palette spec={spec} graph={graph} canEdit={canEdit} onAdd={(type) => add(type)} />
        {/* The canvas needs room: a narrow screen always gets the Outline. */}
        {view === "canvas" ? (
          <div className="hidden @3xl:block">
            <Suspense fallback={<Skeleton className="h-[34rem] rounded-xl" />}>
              <BuilderCanvas spec={spec} graph={graph} canEdit={canEdit} selected={selected} onSelect={setSelected} positions={positions} onPositions={setPositions} onAdd={add} onRemove={remove} onJoin={join} notes={notes} />
            </Suspense>
          </div>
        ) : null}
        <ol aria-label="The builder’s steps" className={cn("grid content-start gap-2", view === "canvas" ? "@3xl:hidden" : "")}>
          {readingOrder(graph, spec.palette).map((one) => (
            <li key={one.id}>{step(one, "outline")}</li>
          ))}
        </ol>
        {view === "canvas" ? (
          <aside aria-label="Selected step" className="hidden content-start gap-2 rounded-xl border border-border bg-card p-3 text-sm @3xl:col-span-2 @3xl:grid @6xl:col-span-1">
            {node ? step(node, "inspector") : <p className="text-xs text-muted-foreground">Select a step on the canvas to change it. Drag a step from the list on the left onto the canvas, or choose it to add it where it usually goes.</p>}
          </aside>
        ) : null}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {said}
      </p>
      {problems.length ? (
        <ul aria-label="What the agent can’t run yet" className="grid gap-0.5 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The agent's steps, by what they are. Drag one onto the canvas, or choose it to add it where it usually goes. */
function Palette<V>({ spec, graph, canEdit, onAdd }: { spec: BuilderSpec<V>; graph: BuilderGraph; canEdit: boolean; onAdd: (type: string) => void }) {
  return (
    <nav aria-label="Steps you can add" className="grid content-start gap-3 rounded-xl border border-border bg-muted/30 p-2.5">
      {CATEGORY_ORDER.map((category) => {
        const items = spec.palette.filter((item) => item.category === category);
        if (!items.length) return null;
        return (
          <div key={category} className="grid gap-1.5">
            <p className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {CATEGORY_WORDS[category].title} <span className="font-normal normal-case">· {CATEGORY_WORDS[category].hint}</span>
            </p>
            <ul className="grid gap-1.5">
              {items.map((item) => (
                <li key={item.type}>
                  <PaletteButton item={item} why={canEdit ? cannotAdd(graph, spec.palette, item.type) : "Owners and Managers change workflows."} onAdd={() => onAdd(item.type)} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function PaletteButton({ item, why, onAdd }: { item: PaletteItem; why: string | null; onAdd: () => void }) {
  const Icon = KIND_ICON[item.kind];
  return (
    <button
      type="button"
      draggable={!why}
      aria-disabled={why ? true : undefined}
      aria-label={`Add ${item.title}`}
      aria-describedby={undefined}
      title={why ?? `${item.description} Drag it onto the canvas, or choose it to add it.`}
      onDragStart={(event) => {
        if (why) return event.preventDefault();
        event.dataTransfer.setData(DRAG_TYPE, item.type);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => {
        if (!why) onAdd();
      }}
      className={cn(
        "grid w-full grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-2 rounded-lg border border-border bg-card px-2.5 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-brand-500",
        why ? "cursor-not-allowed opacity-60" : "cursor-grab hover:border-brand-500/50 hover:bg-brand-500/5 active:cursor-grabbing",
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-4 text-muted-foreground" />
      <span className="grid gap-0.5">
        <span className="font-medium text-strong">{item.title}</span>
        <span className="text-xs text-muted-foreground">{why ?? item.description}</span>
      </span>
    </button>
  );
}

/** One step's settings, where it goes next, and taking it off. In the Outline and beside the canvas. */
function StepEditor<V>({ spec, graph, node, place, canEdit, note, fields, onRemove, onJoin, onClose }: { spec: BuilderSpec<V>; graph: BuilderGraph; node: BuilderNode; place: "inspector" | "outline"; canEdit: boolean; note?: string; fields: ReactNode; onRemove: () => void; onJoin: (from: string, to: string | null, outcome?: string) => void; onClose: () => void }) {
  const item = itemOf(spec.palette, node.type);
  const words = spec.describe(graph, node);
  const Icon = item ? KIND_ICON[item.kind] : null;
  const ways = item && item.category !== "end" ? (item.outcomes?.length ? item.outcomes : [undefined]) : [];
  const targets = graph.nodes.filter((one) => one.id !== node.id && itemOf(spec.palette, one.type)?.category !== "trigger");
  return (
    <div className={cn("grid gap-2", place === "outline" ? "rounded-xl border border-border bg-card p-3 text-sm" : "")}>
      <div className="flex items-start gap-2">
        {Icon ? <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : null}
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {item ? CATEGORY_WORDS[item.category].one : "Step"}
            {item?.fixed ? (
              <span className="ms-1.5 inline-flex items-center gap-1">
                <Lock aria-hidden className="size-3" /> Always here
              </span>
            ) : null}
          </p>
          <p className="font-semibold text-strong">{words.title}</p>
          {words.summary ? <p className="text-xs text-muted-foreground">{words.summary}</p> : null}
        </div>
        {place === "inspector" ? (
          <Button size="xs" variant="ghost" onClick={onClose}>
            Close
          </Button>
        ) : null}
      </div>
      {note ? (
        <Badge variant="info" size="sm" className="justify-self-start whitespace-normal">
          {note}
        </Badge>
      ) : null}
      {fields ? <div className="grid gap-2">{fields}</div> : null}
      {ways.length ? (
        <div className="grid gap-1.5 border-t border-border pt-2">
          {ways.map((outcome) => {
            const next = nextOf(graph, node.id, outcome);
            return (
              <label key={outcome ?? "next"} className="grid gap-1 text-xs">
                <span className="text-muted-foreground">{outcome ? `When “${outcome}”, next` : "Next step"}</span>
                <Select
                  value={next?.id ?? null}
                  disabled={!canEdit}
                  onValueChange={(to) => onJoin(node.id, to ?? null, outcome)}
                  options={targets.map((one) => ({ value: one.id, label: spec.describe(graph, one).title }))}
                  placeholder="Not joined yet"
                  aria-label={`${words.title}: ${outcome ? `next when ${outcome}` : "next step"}`}
                />
              </label>
            );
          })}
        </div>
      ) : null}
      {canEdit && item && !item.fixed ? (
        <div>
          <Button size="xs" variant="ghost" onClick={onRemove} aria-label={`Take “${words.title}” off`}>
            <Trash aria-hidden /> Take off
          </Button>
        </div>
      ) : null}
    </div>
  );
}
