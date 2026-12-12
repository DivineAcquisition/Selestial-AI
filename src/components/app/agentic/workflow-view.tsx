"use client";

/**
 * One workflow, shown as a list or a map. The list is the default and the only view on narrow screens; the map
 * (AI Elements on React Flow) is loaded the first time someone opens it. Both read the same definition.
 */
import { lazy, Suspense, useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { flowOrder, nextSteps, type FlowDefinition } from "@/lib/app/workflow-graph";
import { cn } from "@/lib/utils";

import { LayoutToggle } from "./list-toolbar";
import { StepFact, WorkflowSteps, type WorkflowStep } from "./workflow";

const WorkflowMap = lazy(() => import("./workflow-map"));

/** The list view of a definition: steps in reading order, with where each one goes when that isn't simply on. */
export function flowSteps(flow: FlowDefinition): WorkflowStep[] {
  const order = flowOrder(flow);
  return order.map((step, index) => {
    const next = nextSteps(flow, step.id);
    const following = order[index + 1]?.id;
    const plain = next.length === 0 || (next.length === 1 && next[0].step.id === following && !next[0].outcome);
    return {
      id: step.id,
      kind: step.kind,
      title: step.title,
      summary: step.summary,
      fixed: step.fixed,
      details: plain ? undefined : (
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
      ),
    };
  });
}

type View = "list" | "map";

export function WorkflowView({ flow, label, className }: { flow: FlowDefinition; label: string; className?: string }) {
  const [view, setView] = useState<View>("list");
  return (
    <div className={cn("@container grid gap-3", className)}>
      <div className="hidden justify-end @2xl:flex">
        <LayoutToggle
          label={`Show ${label.toLowerCase()} as`}
          value={view}
          onChange={setView}
          options={[
            { id: "list", label: "List" },
            { id: "map", label: "Map" },
          ]}
        />
      </div>
      {/* A narrow screen always gets the list: a map is no help at phone width. */}
      <div className={view === "map" ? "@2xl:hidden" : undefined}>
        <WorkflowSteps steps={flowSteps(flow)} label={label} />
      </div>
      {view === "map" ? (
        <div className="hidden @2xl:block">
          <Suspense fallback={<Skeleton className="h-[min(36rem,75vh)] rounded-xl" />}>
            <WorkflowMap flow={flow} label={`${label}, as a map`} />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}
