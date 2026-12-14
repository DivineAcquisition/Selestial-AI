"use client";

/**
 * A piece of work that finished part of what it set out to do (section 26): how many of its tasks are done, what
 * was done, what one thing is still waiting, and the action that clears it. Counted from the server's own task
 * states, never estimated; shown only when something really is done and something really is waiting.
 */
import Link from "next/link";

import { ArrowRight, CheckCircle2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type PartialTask = {
  state: string;
  agentName: string;
  blocker?: { words: string; action: { label: string; href: string } } | null;
};

const DONE = new Set(["completed", "ready_for_review"]);
const WAITING = new Set(["waiting_connection", "waiting_info"]);
/** Tasks that will never run in this batch don't count towards it. */
const NOT_COUNTED = new Set(["canceled", "unavailable"]);

const joinNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The card's content, or null when the work isn't partly done. Pure, for tests. */
export function partialOf(tasks: PartialTask[]): { done: number; total: number; summary: string; next: string; action: { label: string; href: string } } | null {
  const counted = tasks.filter((task) => !NOT_COUNTED.has(task.state));
  const done = counted.filter((task) => DONE.has(task.state));
  const waiting = counted.find((task) => WAITING.has(task.state) && task.blocker);
  if (!done.length || !waiting?.blocker) return null;
  const names = [...new Set(done.map((task) => task.agentName))];
  return {
    done: done.length,
    total: counted.length,
    summary: `${joinNames(names)} finished ${done.length === 1 ? "its task" : names.length === 1 ? "its tasks" : "their tasks"}.`,
    next: waiting.blocker.words,
    action: waiting.blocker.action,
  };
}

export function PartialCompletion({ tasks, className }: { tasks: PartialTask[]; className?: string }) {
  const partial = partialOf(tasks);
  if (!partial) return null;
  return (
    <section aria-label="Partly complete" className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-[#6838ef]/20 bg-[#eee8ff]/60 px-3.5 py-3 dark:bg-brand-500/10", className)}>
      <CheckCircle2 className="size-5 shrink-0 text-[#5126c7] dark:text-brand-300" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-strong">
          <span className="tabular-nums">
            {partial.done} of {partial.total}
          </span>{" "}
          tasks completed
        </p>
        <p className="text-sm text-muted-foreground">
          {partial.summary} {partial.next}
        </p>
      </div>
      <Button size="sm" variant="default" render={<Link href={partial.action.href} />}>
        {partial.action.label}
        <ArrowRight className="size-3.5" aria-hidden />
      </Button>
    </section>
  );
}
