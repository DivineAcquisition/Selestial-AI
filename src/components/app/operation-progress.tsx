"use client";

/**
 * What a piece of work has actually done so far (section 26): one line per step the server recorded, each with what
 * happened and when. There is no percentage, no timer and no step that appears on its own: a step shows only once
 * it is in the record, so the list never claims progress the system cannot verify.
 */
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** How a recorded step went: done, a note along the way, failed, or waiting on someone. */
export type ProgressStepKind = "done" | "info" | "failed" | "waiting";
export type ProgressStep = { at: number; words: string; kind: ProgressStepKind };

const DOT: Record<ProgressStepKind, string> = {
  done: "bg-success",
  info: "bg-muted-foreground/50",
  failed: "bg-destructive",
  waiting: "bg-warning",
};

/** Read aloud before each step, since the dot's colour alone carries nothing for a screen reader. */
const SPOKEN: Record<ProgressStepKind, string> = { done: "Done", info: "Note", failed: "Failed", waiting: "Waiting" };

export function OperationProgress({ steps, when, label = "Steps taken", rail = false, className }: { steps: ProgressStep[]; when: (at: number) => ReactNode; label?: string; /** A line down the left, for a compact card. */ rail?: boolean; className?: string }) {
  if (!steps.length) return null;
  return (
    <ol aria-label={label} className={cn("grid gap-1", rail && "border-l border-border pl-3", className)}>
      {steps.map((step, i) => (
        <li key={`${step.at}-${i}`} className={cn(rail ? "relative" : "flex gap-2")}>
          <span className={cn("size-1.5 rounded-full", rail ? "absolute top-1.5 -left-[15.5px]" : "mt-1.5 shrink-0", DOT[step.kind])} aria-hidden />
          <span>
            <span className="sr-only">{SPOKEN[step.kind]}: </span>
            {step.words} <span className="opacity-70">· {when(step.at)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
