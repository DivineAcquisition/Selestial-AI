"use client";

/**
 * What an agent does, as one line of steps in a white box: what starts it, each thing that goes out or is checked, and where it
 * comes to a person. Pressing a step opens its message, its wait and what stops it, right under the line. The steps are the
 * caller's (`WorkflowStep`), so a timeline shows only what the company's own settings and permissions make true.
 */
import { useContext, useId, useState } from "react";

import { SegmentedControl } from "@/components/ui/selection";
import { trayGroup, trayItem } from "@/components/ui/selection/tokens";
import { buttonClasses } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

import { FOCUS, WHITE } from "../glass";
import { OpenButton, ReadOnlyView } from "../open-button";
import { KIND_ICON, KIND_WORDS, type WorkflowStep } from "./workflow";

export type PlaybookFlow = {
  id: string;
  /** The short name it is chosen by: "Quote sent". */
  label: string;
  /** What the line is about, over it: "After a quote is sent". */
  title: string;
  steps: readonly WorkflowStep[];
  /** Said above the line, such as a published workflow that replaces it. */
  note?: React.ReactNode;
  /** An action on the whole line, such as adding a reminder. */
  action?: React.ReactNode;
};

/** How an action under a line of steps looks. */
export const lineAction = buttonClasses({ variant: "outline", className: "max-sm:h-11" });

const COLUMNS: Record<number, string> = {
  1: "@3xl/line:grid-cols-1",
  2: "@3xl/line:grid-cols-2",
  3: "@3xl/line:grid-cols-3",
  4: "@3xl/line:grid-cols-4",
  5: "@3xl/line:grid-cols-5",
  6: "@3xl/line:grid-cols-6",
};

/** An agent's lines of steps in their box, one at a time. Every line stays mounted, so a wait being changed is kept while another shows. */
export function WorkflowTimeline({ flows, className }: { flows: readonly PlaybookFlow[]; className?: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const flow = flows.find((entry) => entry.id === chosen) ?? flows[0];
  if (!flow) return null;
  return (
    <section aria-label={flow.title} className={cn("@container/line rounded-3xl p-4 sm:p-5 @3xl/main:p-6", WHITE, className)}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 @3xl/line:mb-6">
        <h2 className="min-w-0 text-lg leading-tight font-semibold tracking-[-0.025em] text-balance text-strong">{flow.title}</h2>
        <FlowPicker flows={flows} value={flow.id} onChange={setChosen} label="Which steps to show" />
      </div>
      {flows.map((entry) => (
        <div key={entry.id} hidden={entry.id !== flow.id}>
          <Steps flow={entry} />
        </div>
      ))}
    </section>
  );
}

function Steps({ flow }: { flow: PlaybookFlow }) {
  const [picked, setPicked] = useState<string | null>(null);
  const base = useId();
  const { steps } = flow;
  // The line reads on its own: a step opens only when it is pressed. A step that is taken away closes.
  const openId = steps.some((step) => step.id === picked) ? picked : null;
  const opened = steps.find((step) => step.id === openId) ?? null;
  return (
    <>
      {flow.note ? <div className="mb-5 max-w-3xl rounded-2xl bg-brand-500/[.06] px-4 py-3 text-sm leading-relaxed text-strong dark:bg-brand-500/15 [&_a]:font-semibold [&_a]:text-brand-300 [&_a]:underline [&_a]:underline-offset-4">{flow.note}</div> : null}
      <ol aria-label={`${flow.title}, step by step`} className={cn("grid gap-y-1 @3xl/line:gap-x-3", COLUMNS[Math.min(6, Math.max(1, steps.length))])}>
        {steps.map((step, index) => {
          const Icon = KIND_ICON[step.kind];
          const isOpen = step.id === openId;
          const yours = step.kind === "person";
          const last = index === steps.length - 1;
          return (
            <li key={step.id} className="relative min-w-0">
              {!last ? <span aria-hidden className="absolute top-12 bottom-[-0.75rem] left-[1.9rem] w-[3px] bg-brand-500/20 @3xl/line:top-[2.3rem] @3xl/line:right-[calc(-50%-0.75rem)] @3xl/line:bottom-auto @3xl/line:left-1/2 @3xl/line:h-[3px] @3xl/line:w-auto" /> : null}
              <OpenButton
                aria-expanded={isOpen}
                aria-controls={isOpen ? `${base}-open` : undefined}
                onClick={() => setPicked(isOpen ? null : step.id)}
                className={cn("group relative flex w-full items-center gap-4 rounded-2xl p-2 text-left @3xl/line:flex-col @3xl/line:gap-3 @3xl/line:text-center", FOCUS)}
              >
                <span
                  aria-hidden
                  className={cn(
                    "relative grid size-12 shrink-0 place-items-center rounded-full transition-shadow duration-(--duration-fast) motion-reduce:transition-none @3xl/line:size-[3.75rem]",
                    // Violet is what comes to a person, as everywhere else. What the agent does by itself is plain white.
                    yours ? "bg-brand-500 text-white" : "bg-white text-brand-300 shadow-[0_0_0_1px_rgb(33_26_53/.1),0_10px_20px_-16px_rgb(33_26_53/.5)] dark:bg-disc dark:shadow-[0_0_0_1px_rgb(255_255_255/.14)]",
                    yours ? "group-hover:shadow-[0_0_0_5px_rgb(104_56_239/.16)]" : "group-hover:shadow-[0_0_0_1.5px_var(--color-brand-400)]",
                    isOpen && (yours ? "shadow-[0_0_0_5px_rgb(104_56_239/.2)]" : "shadow-[0_0_0_2px_var(--color-brand-500)] dark:shadow-[0_0_0_2px_var(--color-brand-400)]"),
                  )}
                >
                  <Icon className="size-5.5 @3xl/line:size-6" />
                </span>
                <span className="min-w-0 flex-1 @3xl/line:flex-none">
                  {/* A screen reader hears the kind and the title first, then when it happens. */}
                  <span className="flex flex-col-reverse">
                    <span className="block text-base leading-snug font-semibold tracking-[-0.02em] text-balance text-strong">
                      <span className="sr-only">{KIND_WORDS[step.kind]}: </span>
                      {step.title}
                    </span>
                    {step.when ? <span className="block text-sm text-muted-foreground">{step.when}</span> : null}
                  </span>
                  {step.flag ? <span className={cn("mt-1.5 inline-block rounded-full px-2 py-0.5 text-xs font-semibold", step.flag.tone === "attention" ? "bg-brand-500 text-white" : "bg-brand-500/10 text-figure dark:bg-brand-500/25 dark:text-brand-200")}>{step.flag.label}</span> : null}
                </span>
              </OpenButton>
            </li>
          );
        })}
      </ol>
      {opened ? (
        <div id={`${base}-open`} className="mt-5 grid gap-4 border-t border-border pt-5">
          {opened.summary ? <p className={cn("max-w-3xl leading-relaxed", opened.details ? "text-sm text-muted-foreground" : "text-base text-strong")}>{opened.summary}</p> : null}
          {opened.details}
          {opened.fixed ? <p className="max-w-3xl text-sm text-muted-foreground">{opened.fixed}</p> : null}
        </div>
      ) : null}
      {flow.action || (!opened && steps.some((step) => step.details || step.summary)) ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          {!opened && steps.some((step) => step.details || step.summary) ? <p className="text-sm text-muted-foreground">Press a step to read it or change it.</p> : <span />}
          {flow.action}
        </div>
      ) : null}
    </>
  );
}

/** Which of an agent's lines shows. Nothing to choose when there is only one. */
function FlowPicker({ flows, value, onChange, label }: { flows: readonly PlaybookFlow[]; value: string; onChange: (id: string) => void; label: string }) {
  const readOnly = useContext(ReadOnlyView);
  if (flows.length < 2) return null;
  // Choosing what to look at changes nothing, so it stays open to someone who may only read.
  if (readOnly)
    return (
      <div role="group" aria-label={label} className={trayGroup}>
        {flows.map((flow) => (
          <OpenButton key={flow.id} aria-pressed={flow.id === value} onClick={() => onChange(flow.id)} className={trayItem(flow.id === value)}>
            {flow.label}
          </OpenButton>
        ))}
      </div>
    );
  return <SegmentedControl label={label} hideLabel value={value} options={flows.map((flow) => ({ id: flow.id, label: flow.label }))} onChange={onChange} />;
}
