"use client";

/**
 * The internal booking's four steps. Every step edits the same draft, so moving between them keeps
 * everything entered; a step is "done" only when the server's still-needed list has nothing blocking in it.
 */
import { createContext, useContext } from "react";

import { Check } from "@/components/icons";
import { cn } from "@/lib/utils";

export const BOOKING_STEPS = [
  { id: "client", title: "Client & property", sections: ["customer"] },
  { id: "service", title: "Service & scope", sections: ["service"] },
  { id: "schedule", title: "Schedule & team", sections: ["schedule"] },
  { id: "review", title: "Review & confirm", sections: ["payment", "review"] },
] as const;

export type StepId = (typeof BOOKING_STEPS)[number]["id"];

export function stepOfSection(section: string): StepId {
  return BOOKING_STEPS.find((step) => (step.sections as readonly string[]).includes(section))?.id ?? "review";
}

/** Lets a "still needed" item or the phone's Review button open the step it belongs to. */
export const StepNav = createContext<((step: StepId) => void) | null>(null);
export const useStepNav = () => useContext(StepNav);

export function StepRail({ current, onGo, todo }: { current: StepId; onGo: (step: StepId) => void; todo: Record<StepId, number | null> }) {
  const index = BOOKING_STEPS.findIndex((step) => step.id === current);
  return (
    <nav aria-label="Booking steps">
      <ol className="grid grid-cols-4 gap-1.5">
        {BOOKING_STEPS.map((step, i) => {
          const left = todo[step.id];
          const done = left === 0;
          const on = step.id === current;
          return (
            <li key={step.id}>
              <button
                type="button"
                onClick={() => onGo(step.id)}
                aria-current={on ? "step" : undefined}
                className={cn(
                  "flex w-full items-center gap-2 rounded-xl border px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500 @2xl/main:px-3",
                  on ? "border-brand-500/60 bg-brand-500/6" : "border-border bg-card hover:border-brand-500/30",
                )}
              >
                <span aria-hidden className={cn("grid size-6 shrink-0 place-content-center rounded-full text-xs font-semibold tabular-nums", done ? "bg-success/12 text-success-foreground ring-1 ring-success/30" : on ? "bg-brand-500 text-white" : i < index ? "bg-muted text-strong" : "bg-muted text-muted-foreground")}>
                  {done ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className={cn("block truncate text-xs font-medium @2xl/main:text-sm", on ? "text-strong" : "text-muted-foreground")}>{step.title}</span>
                  <span className="hidden truncate text-[11px] text-muted-foreground @2xl/main:block">{left === null ? " " : done ? "Done" : `${left} to do`}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
