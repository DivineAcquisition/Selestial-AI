"use client";

/**
 * The workflow as a numbered list: the whole editor on a phone, and beside the canvas for anyone who would rather
 * read it. Steps are added, moved, copied and taken out with buttons, so nothing here needs dragging.
 */
import { AlertTriangle, Split, CheckCircle2, ChevronRight, Clock, Lock, MessageSquareText, Plus, Sparkles, User, Zap } from "@/components/icons";
import { ActionMenu } from "@/components/app/clients/menu";
import { outlineOf, recordOf, TRIGGER } from "@/lib/app/studio/canvas";
import { cn } from "@/lib/utils";

import { triggerOf } from "../../../../../convex/lib/workflows/custom/catalog";
import { groupWords, stepWords } from "../../../../../convex/lib/workflows/custom/describe";
import { canMove } from "../../../../../convex/lib/workflows/custom/edit";
import { exitsOf, stepById, type Definition } from "../../../../../convex/lib/workflows/custom/types";
import { iconOf, type RunPath, type Spot, type StepMark } from "./drag";

const ICON = { trigger: Zap, message: MessageSquareText, wait: Clock, branch: Split, person: User, agent: Sparkles, end: CheckCircle2 } as const;

export function Outline({
  definition: def,
  selected,
  onSelect,
  canEdit,
  onAdd,
  onMove,
  onCopy,
  onRemove,
  marks,
  locked,
  changed,
  run,
  className,
}: {
  definition: Definition;
  selected: string | null;
  onSelect: (id: string) => void;
  canEdit: boolean;
  onAdd: (spot: Spot) => void;
  onMove: (id: string, direction: "up" | "down") => void;
  onCopy: (id: string) => void;
  onRemove: (id: string) => void;
  marks: ReadonlyMap<string, StepMark>;
  locked: readonly string[];
  changed: readonly string[];
  run: RunPath | null;
  className?: string;
}) {
  const record = recordOf(def);
  const trigger = triggerOf(def.trigger.key);
  const rows = outlineOf(def);
  const inset = (depth: number) => ({ marginInlineStart: `${Math.min(depth, 4) * 1}rem` });
  return (
    <ol aria-label="Steps in order" className={cn("mx-auto grid w-full max-w-2xl content-start gap-1.5 p-4 pb-32", className)} data-testid="studio-outline">
      <li>
        <RowButton number={null} icon="trigger" eyebrow="Starts when" title={trigger?.label ?? "Choose what starts it"} detail={def.trigger.only?.conditions.length && record ? groupWords(def.trigger.only, record, "Only when ") : (trigger?.detail ?? "Nothing starts this workflow yet")} mark={marks.get(TRIGGER) ?? null} on={selected === TRIGGER} onClick={() => onSelect(TRIGGER)} id={TRIGGER} />
      </li>
      {rows.map((row, index) => {
        if (row.kind === "loose")
          return (
            <li key="loose" className="mt-4 text-xs font-medium text-warning-foreground">
              Not connected to anything yet
            </li>
          );
        if (row.kind === "way")
          return (
            <li key={`${row.from}|${row.exit}|way`} style={inset(row.depth)} className="mt-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Split aria-hidden className="size-3.5" /> {row.label}
            </li>
          );
        if (row.kind === "goes_to")
          return (
            <li key={`${row.from}|${row.exit}|to`} style={inset(row.depth)}>
              <button type="button" onClick={() => onSelect(row.to)} className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                Carries on at step {row.number} <ChevronRight aria-hidden className="size-3" />
              </button>
            </li>
          );
        if (row.kind === "open")
          return (
            <li key={`${row.from}|${row.exit}|open|${index}`} style={inset(row.depth)}>
              {canEdit ? (
                <button type="button" onClick={() => onAdd({ from: row.from, exit: row.exit })} className="inline-flex min-h-9 w-full cursor-pointer items-center gap-1.5 rounded-xl border border-dashed border-brand-500/40 px-3 text-sm font-medium text-brand-300 hover:bg-brand-subtle focus-visible:outline-2 focus-visible:outline-brand-500">
                  <Plus aria-hidden className="size-4" /> Add a step
                </button>
              ) : (
                <p className="px-2 text-xs text-muted-foreground">Nothing after this.</p>
              )}
            </li>
          );
        const step = stepById(def, row.id)!;
        const words = record ? stepWords(step, record) : { title: step.title ?? step.id, detail: "", owner: "" };
        const exits = exitsOf(step);
        const held = locked.includes(step.id);
        return (
          <li key={row.id} style={inset(row.depth)} className="group/step flex items-stretch gap-1">
            <RowButton number={row.number} icon={iconOf(step)} eyebrow={words.owner} title={words.title} detail={words.detail} mark={marks.get(step.id) ?? null} locked={held} changed={changed.includes(step.id)} on={selected === step.id} onClick={() => onSelect(step.id)} id={step.id} run={run ? (run.here === step.id ? "here" : run.been.has(step.id) ? "been" : "not") : null} />
            {canEdit ? (
              <ActionMenu
                label={`More for step ${row.number}, ${words.title}`}
                className="self-center"
                actions={[
                  { label: "Add a step before", onSelect: () => onAdd(before(def, step.id)) },
                  ...(exits.length === 1 ? [{ label: "Add a step after", onSelect: () => onAdd({ from: step.id, exit: exits[0].key }) }] : []),
                  { label: "Move up", disabled: !canMove(def, step.id, "up"), onSelect: () => onMove(step.id, "up") },
                  { label: "Move down", disabled: !canMove(def, step.id, "down"), onSelect: () => onMove(step.id, "down") },
                  { label: "Make a copy", onSelect: () => onCopy(step.id) },
                  { label: "Take it out", danger: true, onSelect: () => onRemove(step.id) },
                ]}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** The way out that leads to this step: the first one, when several do. */
function before(def: Definition, id: string): Spot {
  if (def.start === id) return { from: TRIGGER, exit: "start" };
  for (const step of def.steps) for (const exit of exitsOf(step)) if (exit.to === id) return { from: step.id, exit: exit.key };
  return { from: TRIGGER, exit: "start" };
}

function RowButton({ number, icon, eyebrow, title, detail, mark, locked, changed, on, onClick, id, run = null }: { number: string | null; icon: keyof typeof ICON; eyebrow: string; title: string; detail: string; mark: StepMark | null; locked?: boolean; changed?: boolean; on: boolean; onClick: () => void; id: string; run?: "here" | "been" | "not" | null }) {
  const Icon = ICON[icon];
  return (
    <button
      type="button"
      data-step={id}
      aria-current={on ? "true" : undefined}
      onClick={onClick}
      className={cn(
        "flex w-full min-w-0 cursor-pointer gap-3 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-brand-500",
        on || run === "here" ? "border-brand-500 ring-3 ring-brand-500/15" : mark?.tone === "problem" ? "border-destructive/50" : changed ? "border-brand-400" : "border-border hover:border-brand-soft",
        run === "not" && "opacity-50",
      )}
    >
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-subtle text-brand-500 dark:text-brand-300">
        <Icon className="size-4" />
      </span>
      <span className="grid min-w-0 gap-px">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {number ? <span className="font-medium tabular-nums text-strong">{number}</span> : null}
          {eyebrow}
          {locked ? (
            <span className="inline-flex items-center gap-0.5">
              <Lock aria-hidden className="size-3" /> Locked
            </span>
          ) : null}
          {changed ? <span className="font-medium text-brand-300">Changed</span> : null}
        </span>
        <span className="text-sm font-semibold break-words text-strong">{title}</span>
        <span className={cn("text-xs break-words", mark?.tone === "problem" ? "text-destructive-foreground" : mark ? "text-warning-foreground" : "text-muted-foreground")}>
          {mark ? <AlertTriangle aria-hidden className="me-1 inline size-3 align-[-1px]" /> : null}
          {mark?.words ?? detail}
        </span>
      </span>
    </button>
  );
}
