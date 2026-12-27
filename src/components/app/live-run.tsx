/**
 * An agent's work on one thing while it is under way: the agent on its own line, what is behind it, what it is on now and
 * what is still to come. Every step is the record's own (lib/dispatch/run.ts). The rings move only while something is
 * really being waited for. Finished work keeps the drawing, its line whole, over the ordinary trace of what happened.
 */
import { THREAD } from "@/components/art/threads";
import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { Check, Hand, X } from "@/components/icons";
import { cn } from "@/lib/utils";

import type { RunStep } from "../../../convex/lib/dispatch/run";
import { RunTrace } from "./run-trace";

export function LiveRun({ steps, agent = "dispatch" }: { steps: RunStep[]; agent?: AgentId }) {
  const now = steps.findIndex((step) => step.state === "waiting" || step.state === "needs_you" || step.state === "blocked");
  const colour = THREAD[agent];
  if (now < 0) {
    const last = steps.findLast((row) => row.state === "done");
    if (!last) return <RunTrace steps={steps} />;
    return (
      <div className="grid gap-5 overflow-hidden">
        <div className="relative grid place-items-center pt-2">
          <span aria-hidden className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2" style={{ backgroundColor: colour }} />
          <span className="relative inline-flex rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${colour}` }}>
            <AgentAvatar agent={agent} size="lg" />
            <span aria-hidden className="absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full border-2 border-card bg-success text-white dark:text-background">
              <Check className="size-3.5" />
            </span>
          </span>
        </div>
        <div className="text-center">
          <p className="font-heading text-xl font-semibold tracking-tight text-balance text-strong">{last.label}</p>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">{last.detail}</p>
        </div>
        <RunTrace steps={steps} />
      </div>
    );
  }
  const step = steps[now];
  const live = step.state === "waiting";
  return (
    <div className="grid gap-5 overflow-hidden">
      <div className="relative grid place-items-center pt-4 pb-1">
        <span aria-hidden className="absolute top-1/2 left-0 h-1.5 w-[calc(50%-2.25rem)] -translate-y-1/2 rounded-r-full" style={{ backgroundColor: colour }} />
        <span aria-hidden className="absolute top-1/2 right-0 w-[calc(50%-2.75rem)] -translate-y-1/2 border-t-4 border-dotted border-border" />
        <span className="relative grid size-28 place-items-center">
          {[112, 92].map((size, i) => (
            <span key={size} aria-hidden className={cn("absolute rounded-full border-2", live && "thread-pulse")} style={{ width: size, height: size, borderColor: colour, opacity: i ? 0.5 : 0.28, animationDelay: `${i * 0.4}s` }} />
          ))}
          <span className="relative inline-flex rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${colour}` }}>
            <AgentAvatar agent={agent} size="lg" />
          </span>
        </span>
      </div>
      <div className="text-center">
        <p className="font-heading text-xl font-semibold tracking-tight text-balance text-strong">{step.label}</p>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">{step.detail}</p>
      </div>
      <ol aria-label="Steps" className="grid gap-2">
        {steps.map((row, i) => (
          <li key={row.key} aria-current={i === now ? "step" : undefined} className="flex items-center gap-3 text-sm">
            <span
              className={cn("grid size-6 shrink-0 place-items-center rounded-full border-2", row.state === "done" ? "text-white" : i === now ? "bg-card text-strong" : "border-dashed border-border")}
              style={row.state === "done" ? { backgroundColor: "var(--success)", borderColor: "var(--success)" } : i === now ? { borderColor: colour } : undefined}
              aria-hidden
            >
              {row.state === "done" ? <Check className="size-3.5" /> : row.state === "needs_you" ? <Hand className="size-3" /> : row.state === "blocked" ? <X className="size-3" /> : i === now ? <span className="size-2 rounded-full" style={{ backgroundColor: colour }} /> : null}
            </span>
            <span className={cn("min-w-0", i === now ? "font-semibold text-strong" : row.state === "todo" ? "text-muted-foreground" : "text-foreground")}>
              {row.label}
              <span className="sr-only">{row.state === "done" ? ", done" : i === now ? ", now" : ", not reached"}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
