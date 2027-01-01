"use client";

/**
 * What an agent does, as one line of steps on violet: what starts it, each thing that goes out or is checked, and where it
 * comes to a person. Pressing a step opens its message, its wait and what stops it, right under the line. The steps are the
 * caller's (`WorkflowStep`), so a timeline shows only what the company's own settings and permissions make true.
 */
import { useContext, useId, useState } from "react";

import { SegmentedControl } from "@/components/ui/selection";
import { trayGroup, trayItem } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { VioletPanel } from "../one-answer";
import { OpenButton, ReadOnlyView } from "../open-button";
import { KIND_ICON, KIND_WORDS, type WorkflowStep } from "./workflow";

export type PlaybookFlow = {
  id: string;
  /** The short name it is chosen by: "Quote sent". */
  label: string;
  /** The page's headline while it shows: "After a quote is sent". */
  title: string;
  steps: readonly WorkflowStep[];
  /** Said above the line, such as a published workflow that replaces it. */
  note?: React.ReactNode;
  /** An action on the whole line, such as adding a reminder. */
  action?: React.ReactNode;
};

const COLUMNS: Record<number, string> = {
  1: "@3xl/line:grid-cols-1",
  2: "@3xl/line:grid-cols-2",
  3: "@3xl/line:grid-cols-3",
  4: "@3xl/line:grid-cols-4",
  5: "@3xl/line:grid-cols-5",
  6: "@3xl/line:grid-cols-6",
};

export function WorkflowTimeline({ flow, className }: { flow: PlaybookFlow; className?: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const base = useId();
  const { steps } = flow;
  // The line reads on its own: a step opens only when it is pressed. A step that is taken away closes.
  const openId = steps.some((step) => step.id === picked) ? picked : null;
  const opened = steps.find((step) => step.id === openId) ?? null;
  return (
    <VioletPanel label={flow.title} className={cn("@container/line p-4 sm:p-6 @3xl/main:p-8", className)}>
      {flow.note ? <div className="mb-5 max-w-3xl rounded-2xl bg-white/14 px-4 py-3 text-sm leading-relaxed text-white ring-1 ring-white/20 ring-inset [&_a]:font-semibold [&_a]:text-white [&_a]:underline [&_a]:underline-offset-4">{flow.note}</div> : null}
      <ol aria-label={`${flow.title}, step by step`} className={cn("grid gap-y-1 @3xl/line:gap-x-3", COLUMNS[Math.min(6, Math.max(1, steps.length))])}>
        {steps.map((step, index) => {
          const Icon = KIND_ICON[step.kind];
          const isOpen = step.id === openId;
          const yours = step.kind === "person";
          const last = index === steps.length - 1;
          return (
            <li key={step.id} className="relative min-w-0">
              {!last ? <span aria-hidden className="absolute top-12 bottom-[-0.75rem] left-[1.9rem] w-1.5 rounded-full bg-white/26 @3xl/line:top-[2.35rem] @3xl/line:right-[calc(-50%-0.75rem)] @3xl/line:bottom-auto @3xl/line:left-1/2 @3xl/line:h-1.5 @3xl/line:w-auto" /> : null}
              <OpenButton
                aria-expanded={isOpen}
                aria-controls={isOpen ? `${base}-open` : undefined}
                onClick={() => setPicked(isOpen ? null : step.id)}
                className="group relative flex w-full items-center gap-4 rounded-2xl p-2 text-left focus-visible:outline-2 focus-visible:outline-white motion-reduce:transition-none @3xl/line:flex-col @3xl/line:gap-3 @3xl/line:text-center"
              >
                <span
                  aria-hidden
                  className={cn(
                    "relative grid size-12 shrink-0 place-items-center rounded-full transition-shadow duration-(--duration-fast) group-hover:shadow-[0_0_0_6px_rgb(255_255_255/.2)] motion-reduce:transition-none @3xl/line:size-[3.75rem]",
                    yours ? "bg-[#ffd070] text-[#5d3f00]" : step.kind === "end" ? "bg-later-soft text-[#3f1fa3]" : "bg-white text-[#5a2bdc]",
                    isOpen && "shadow-[0_0_0_6px_rgb(255_255_255/.32)]",
                  )}
                >
                  <Icon className="size-5.5 @3xl/line:size-6.5" />
                </span>
                <span className="min-w-0 flex-1 @3xl/line:flex-none">
                  {/* A screen reader hears the kind and the title first, then when it happens. */}
                  <span className="flex flex-col-reverse">
                    <span className="block text-base leading-snug font-semibold tracking-[-0.02em] text-balance">
                      <span className="sr-only">{KIND_WORDS[step.kind]}: </span>
                      {step.title}
                    </span>
                    {step.when ? <span className="block text-sm text-white/82">{step.when}</span> : null}
                  </span>
                  {step.flag ? <span className={cn("mt-1.5 inline-block rounded-full px-2 py-0.5 text-xs font-semibold", step.flag.tone === "attention" ? "bg-[#ffd070] text-[#5d3f00]" : "bg-white/18 text-white ring-1 ring-white/30 ring-inset")}>{step.flag.label}</span> : null}
                </span>
              </OpenButton>
            </li>
          );
        })}
      </ol>
      {opened ? (
        <div id={`${base}-open`} className="mt-5 grid gap-4 rounded-[1.35rem] bg-card p-4 text-foreground sm:p-5">
          {opened.summary ? <p className={cn("max-w-3xl leading-relaxed", opened.details ? "text-sm text-muted-foreground" : "text-base text-strong")}>{opened.summary}</p> : null}
          {opened.details}
          {opened.fixed ? <p className="max-w-3xl text-sm text-muted-foreground">{opened.fixed}</p> : null}
        </div>
      ) : steps.some((step) => step.details || step.summary) ? (
        <p className="mt-4 text-sm text-white/85 @3xl/line:text-center">Press a step to read it or change it.</p>
      ) : null}
      {flow.action ? <div className="mt-4 flex flex-wrap gap-2">{flow.action}</div> : null}
    </VioletPanel>
  );
}

/** Which of an agent's lines shows. Nothing to choose when there is only one. */
export function FlowPicker({ flows, value, onChange, label }: { flows: readonly PlaybookFlow[]; value: string; onChange: (id: string) => void; label: string }) {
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
