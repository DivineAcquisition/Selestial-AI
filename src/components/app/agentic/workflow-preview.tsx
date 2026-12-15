"use client";

/**
 * A workflow's Preview: the owner walks one path through it, choosing what happens wherever a step goes more than
 * one way, and sees what each step does on the way (its words, what the implementation fixes, and the step's own
 * inspector, such as the message a customer would read). Every step and way forward comes from the workflow's
 * definition (lib/app/workflow-walk.ts). Nothing is scheduled, sent, saved or changed, and the panel says so; the
 * workflow's Test run is what runs the real rules.
 */
import { ArrowLeft, Eye, RotateCcw } from "@/components/icons";
import { LiveList, LiveRow } from "@/components/motion/live";
import { Button } from "@/components/ui/button";
import type { FlowDefinition } from "@/lib/app/workflow-graph";
import { advance, currentStep, stepBack, walkChoices, walkWords, type Walk } from "@/lib/app/workflow-walk";
import { cn } from "@/lib/utils";

import { KIND_ICON, KIND_WORDS } from "./workflow";

/** The note every Preview carries, so a walk is never read as something that happened. */
export function PreviewNote({ onRestart, canRestart }: { onRestart: () => void; canRestart: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-500/5 px-3 py-2 text-sm">
      <Eye aria-hidden className="size-4 shrink-0 text-brand-300" />
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-semibold text-strong">Preview.</span> <span className="text-muted-foreground">Choose what happens at each step to see where it leads. Nothing is sent, saved or changed.</span>
      </p>
      <Button size="sm" variant="ghost" onClick={onRestart} disabled={!canRestart}>
        <RotateCcw aria-hidden />
        Start over
      </Button>
    </div>
  );
}

/** The step the walk is on, its ways forward, and the path so far. Beside the map on wide screens, alone on narrow. */
export function WalkPanel({ flow, walk, onWalk, inspect, className }: { flow: FlowDefinition; walk: Walk; onWalk: (next: Walk) => void; inspect?: Readonly<Partial<Record<string, React.ReactNode>>>; className?: string }) {
  const here = currentStep(flow, walk);
  const choices = walkChoices(flow, walk);
  const plain = choices.length === 1 && !choices[0].outcome;
  if (!here) return <p className="text-sm text-muted-foreground">{walkWords(flow, walk)}</p>;
  const Icon = KIND_ICON[here.kind];
  const extra = inspect?.[here.id];
  const ids = walk.map((stop, index) => `${index}:${stop.id}`);
  return (
    <section aria-label="Preview step" className={cn("grid content-start gap-3 rounded-xl border border-border bg-card p-3 text-sm", className)}>
      <p role="status" aria-live="polite" className="sr-only">
        {walkWords(flow, walk)}
      </p>
      <div className="grid gap-0.5">
        <p className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
          <Icon aria-hidden className="size-3.5" />
          {KIND_WORDS[here.kind]} · Step {walk.length}
        </p>
        <h4 className="font-semibold text-strong">{here.title}</h4>
        {here.summary ? <p className="text-xs text-strong">{here.summary}</p> : null}
        {here.fixed ? <p className="text-xs text-muted-foreground">{here.fixed}</p> : null}
      </div>
      {extra ? <div className="border-t border-border pt-2">{extra}</div> : null}
      <div className="grid gap-1.5 border-t border-border pt-2">
        {here.kind === "end" ? (
          <p className="text-xs text-muted-foreground">The workflow ends here on this path.</p>
        ) : choices.length === 0 ? (
          <p className="text-xs text-muted-foreground">{walkWords(flow, walk)}</p>
        ) : plain ? (
          <Button size="sm" className="justify-self-start" onClick={() => onWalk(advance(flow, walk, choices[0].step.id))}>
            Next: {choices[0].step.title}
          </Button>
        ) : (
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-2xs font-medium text-muted-foreground">What happens?</legend>
            {choices.map((choice) => (
              <Button key={choice.step.id + (choice.outcome ?? "")} size="sm" variant="outline" className="h-auto justify-start py-1.5 text-start whitespace-normal" onClick={() => onWalk(advance(flow, walk, choice.step.id, choice.outcome))}>
                <span className="grid">
                  <span className="text-strong">{choice.outcome ?? "Then"}</span>
                  <span className="text-2xs font-normal text-muted-foreground">Goes to: {choice.step.title}</span>
                </span>
              </Button>
            ))}
          </fieldset>
        )}
        {walk.length > 1 ? (
          <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => onWalk(stepBack(walk))}>
            <ArrowLeft aria-hidden />
            Back
          </Button>
        ) : null}
      </div>
      <div className="grid gap-1 border-t border-border pt-2">
        <p className="text-2xs font-medium text-muted-foreground">The path so far</p>
        <LiveList ids={ids} label="The path so far" className="grid gap-1 text-xs">
          {(arrived) =>
            walk.map((stop, index) => {
              const step = flow.steps.find((entry) => entry.id === stop.id);
              const last = index === walk.length - 1;
              return (
                <LiveRow key={ids[index]} arrived={arrived.has(ids[index])} className="flex gap-2" data-here={last ? "true" : "false"}>
                  <span aria-hidden className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[0.625rem] tabular-nums", last ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground")}>
                    {index + 1}
                  </span>
                  <span className={cn("min-w-0", last ? "font-medium text-strong" : "text-muted-foreground")}>
                    {stop.outcome ? <span className="text-muted-foreground">{stop.outcome} → </span> : null}
                    {step?.title}
                    {last ? <span className="sr-only"> (you are here)</span> : null}
                  </span>
                </LiveRow>
              );
            })
          }
        </LiveList>
      </div>
    </section>
  );
}
