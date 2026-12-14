"use client";

/**
 * One workflow, shown as a list, a map or a Preview. The list is the default; the map (AI Elements on React Flow) is
 * loaded the first time someone opens it and is never shown on narrow screens. Preview walks one path through the
 * workflow, on the map where there is room and as a panel where there is not. All three read the same definition.
 */
import { lazy, Suspense, useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { flowOrder, nextSteps, type FlowDefinition } from "@/lib/app/workflow-graph";
import { startWalk, trailOf, type Walk } from "@/lib/app/workflow-walk";
import { cn } from "@/lib/utils";

import { LayoutToggle } from "./list-toolbar";
import { PreviewNote, WalkPanel } from "./workflow-preview";
import { StepFact, WorkflowSteps, type WorkflowStep } from "./workflow";

const WorkflowMap = lazy(() => import("./workflow-map"));

/** The list view of a definition: steps in reading order, with where each one goes when that isn't simply on. */
export function flowSteps(flow: FlowDefinition, changed: readonly string[] = [], inspect: Inspect = {}): WorkflowStep[] {
  const order = flowOrder(flow);
  return order.map((step, index) => {
    const next = nextSteps(flow, step.id);
    const following = order[index + 1]?.id;
    const plain = next.length === 0 || (next.length === 1 && next[0].step.id === following && !next[0].outcome);
    const extra = inspect[step.id];
    const where = plain ? null : (
      <StepFact label="What happens next">
        <ul className="grid gap-0.5">
          {next.map((entry) => (
            <li key={entry.step.id}>
              {entry.outcome ? <span className="text-muted-foreground">{entry.outcome}: </span> : null}
              {entry.step.title}
            </li>
          ))}
        </ul>
      </StepFact>
    );
    return {
      id: step.id,
      kind: step.kind,
      title: step.title,
      summary: step.summary,
      fixed: step.fixed,
      ...(changed.includes(step.id) ? { flag: { label: "Changed", tone: "changed" as const } } : {}),
      details:
        where || extra ? (
          <>
            {extra}
            {where}
          </>
        ) : undefined,
    };
  });
}

/** What opens with a step, by its id: a message's inspector (components/app/workflows/message-designer.tsx). */
export type Inspect = Readonly<Partial<Record<string, React.ReactNode>>>;

type View = "list" | "map" | "preview";

const WAYS: readonly { id: View; label: string }[] = [
  { id: "list", label: "List" },
  { id: "map", label: "Map" },
  { id: "preview", label: "Preview" },
];

export function WorkflowView({ flow, label, changed, inspect, className, listOnly = false }: { flow: FlowDefinition; label: string; /** Step ids a draft changes: marked "Changed" in both views. */ changed?: readonly string[]; /** What opens with a step, in both views. */ inspect?: Inspect; className?: string; /** No Map: the screen draws the workflow on its own canvas (the workflow builder). */ listOnly?: boolean }) {
  const [view, setView] = useState<View>("list");
  // A walk belongs to the definition it walked: a changed draft starts it again.
  const [walked, setWalked] = useState<{ flow: FlowDefinition; walk: Walk } | null>(null);
  const walk = walked?.flow === flow ? walked.walk : startWalk(flow);
  const onWalk = (next: Walk) => setWalked({ flow, walk: next });
  const trail = trailOf(walk);
  const restart = () => setWalked(null);
  // With listOnly the screen draws the workflow on its own canvas, so there is no Map to choose.
  const toggle = (narrow: boolean) => (
    <LayoutToggle
      label={`Show ${label.toLowerCase()} as`}
      value={(narrow || listOnly) && view === "map" ? "list" : view}
      onChange={setView}
      options={narrow || listOnly ? WAYS.filter((way) => way.id !== "map") : WAYS}
    />
  );
  return (
    <div className={cn("@container grid gap-3", className)}>
      <div className="flex justify-end @2xl:hidden">{toggle(true)}</div>
      <div className="hidden justify-end @2xl:flex">{toggle(false)}</div>
      {view === "preview" ? (
        <>
          <PreviewNote onRestart={restart} canRestart={walk.length > 1} />
          <WalkPanel flow={flow} walk={walk} onWalk={onWalk} inspect={inspect} className="@2xl:hidden" />
          <div className="hidden @2xl:block">
            <Suspense fallback={<Skeleton className="h-[min(36rem,75vh)] rounded-xl" />}>
              <WorkflowMap flow={flow} label={`${label}, preview`} changed={changed} trail={trail} side={<WalkPanel flow={flow} walk={walk} onWalk={onWalk} inspect={inspect} />} />
            </Suspense>
          </div>
        </>
      ) : null}
      {/* A narrow screen always gets the list: a map is no help at phone width. */}
      <div className={view === "map" ? "@2xl:hidden" : view === "preview" ? "hidden" : undefined}>
        <WorkflowSteps steps={flowSteps(flow, changed, inspect)} label={label} />
      </div>
      {view === "map" ? (
        <div className="hidden @2xl:block">
          <Suspense fallback={<Skeleton className="h-[min(36rem,75vh)] rounded-xl" />}>
            <WorkflowMap flow={flow} label={`${label}, as a map`} changed={changed} inspect={inspect} />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}
