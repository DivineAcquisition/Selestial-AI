"use client";

/**
 * One question at a time for a booking or a proposal (docs/sales/02-pages.md). Every section stays mounted, so nothing typed
 * is lost by moving on; only the one being answered shows. The step is in the address (`#schedule`), so a link from the
 * summary's "Still needed" opens it, and Back goes to the step before.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { ArrowRight, Check } from "@/components/icons";
import { cn } from "@/lib/utils";

export type Step = { id: string; /** One word on the step: "When". */ label: string; /** The question it asks: "When should we come?" */ question: string; /** What was answered, in a few words. */ value?: string | null; done: boolean };

type Stepped = { active: string; questionOf: (id: string) => string | null; next: Step | null; previous: Step | null };
const StepContext = createContext<Stepped | null>(null);
/** Set inside a stepped workspace; a section draws itself as the page's one question (kit.tsx FormSection). */
export const useStepped = () => useContext(StepContext);

const press = "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-5 text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

/** Back and on to the next question, under the one being answered. Moving on is never blocked: the summary says what is left. */
export function StepFoot() {
  const stepped = useStepped();
  if (!stepped || (!stepped.next && !stepped.previous)) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line-subtle pt-5">
      {stepped.next ? (
        <a href={`#${stepped.next.id}`} className={cn(press, "ui-btn-primary bg-brand-500 text-white shadow-[var(--primary-shadow,0_1px_2px_rgba(33,26,53,0.12))]")}>
          Next: {stepped.next.label.toLowerCase()} <ArrowRight aria-hidden className="size-4" />
        </a>
      ) : null}
      {stepped.previous ? (
        <a href={`#${stepped.previous.id}`} className={cn(press, "text-muted-foreground hover:bg-state-hover hover:text-strong")}>
          Back
        </a>
      ) : null}
    </div>
  );
}

export function Stepper({ label, steps, ready = true, children }: { label: string; steps: readonly Step[]; /** False while what is done isn't known yet, so no step is opened on a guess. */ ready?: boolean; children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null);
  const ids = steps.map((step) => step.id).join("|");
  useEffect(() => {
    const read = () => {
      const hash = window.location.hash.replace(/^#/, "");
      setActive((current) => (ids.split("|").includes(hash) ? hash : window.location.hash ? current : null));
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [ids]);
  // The first question still open when the draft was opened: settled once, so answering it doesn't move the page along.
  const firstOpen = steps.find((step) => !step.done)?.id ?? steps[steps.length - 1].id;
  const [start, setStart] = useState<string | null>(null);
  if (ready && start === null) setStart(firstOpen);
  const current = active ?? start ?? steps[0].id;
  const at = Math.max(0, steps.findIndex((step) => step.id === current));
  return (
    <StepContext.Provider value={{ active: current, questionOf: (id) => steps.find((step) => step.id === id)?.question ?? null, next: steps[at + 1] ?? null, previous: steps[at - 1] ?? null }}>
      <nav aria-label={label} className="mb-6 flex gap-1.5 overflow-x-auto [scrollbar-width:none] @2xl/main:gap-2 [&::-webkit-scrollbar]:hidden">
        {steps.map((step, index) => {
          const on = step.id === current;
          const done = step.done && index < steps.length - 1;
          return (
            <a
              key={step.id}
              href={`#${step.id}`}
              aria-current={on ? "step" : undefined}
              className={cn(
                "min-w-16 flex-1 rounded-2xl px-2 py-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none @2xl/main:px-4 @2xl/main:py-3 @2xl/main:text-left",
                on ? "bg-[linear-gradient(176deg,#7a4df7,#5729d2)] text-white" : done ? "bg-success/12 text-success-foreground hover:bg-success/18" : "bg-brand-500/8 text-muted-foreground hover:bg-brand-500/14 hover:text-strong",
              )}
            >
              <span className="flex items-center justify-center gap-1 text-sm font-semibold @2xl/main:justify-start @2xl/main:text-base">
                {step.label}
                {done && !on ? <Check aria-hidden className="size-3.5" /> : null}
                <span className="sr-only">{done ? " (complete)" : ""}</span>
              </span>
              <span className={cn("hidden truncate text-sm @2xl/main:block", on ? "text-white/85" : "")}>{step.value || (on ? "Now" : done ? "Done" : "To do")}</span>
            </a>
          );
        })}
      </nav>
      {children}
    </StepContext.Provider>
  );
}
