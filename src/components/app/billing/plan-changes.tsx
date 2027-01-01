"use client";

/**
 * A plan card's detail: what moving to the plan changes against the plan the company is on (agents added or removed,
 * credits, team limits, objectives, features), or, on the current plan's card, what it holds. Read from plan-diff.ts.
 * Direction is said in words and an arrow, never by colour alone.
 */
import { AvatarStack } from "@/components/app/billing/visuals";
import { ArrowDown, ArrowRight, ArrowUp, Check } from "@/components/icons";
import { cn } from "@/lib/utils";

import type { Change } from "./plan-diff";

const n = (value: number) => value.toLocaleString("en-US");

function Mark({ direction }: { direction: "gain" | "loss" | "same" }) {
  if (direction === "gain")
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#F3EFFF] text-[#5B2FE0] dark:bg-white/10 dark:text-[#C3B6FE]">
        <ArrowUp className="size-3.5" aria-hidden />
        <span className="sr-only">More: </span>
      </span>
    );
  if (direction === "loss")
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-warning/15 text-warning-foreground">
        <ArrowDown className="size-3.5" aria-hidden />
        <span className="sr-only">Less: </span>
      </span>
    );
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
      <Check className="size-3.5" aria-hidden />
      <span className="sr-only">Same: </span>
    </span>
  );
}

function Row({ change, includedView }: { change: Change; includedView: boolean }) {
  const direction = includedView ? "same" : change.direction;
  const tone = cn("flex items-start gap-3 rounded-xl border px-3 py-2.5 text-sm", direction === "gain" ? "border-[#7B57FA]/20 bg-[#FAF8FF] dark:border-white/10 dark:bg-white/[0.04]" : direction === "loss" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : "border-border bg-background/60");
  if (change.kind === "agents")
    return (
      <li className={tone}>
        <Mark direction={direction} />
        <div className="grid min-w-0 flex-1 gap-2">
          <p className="font-medium text-strong">
            {change.direction === "gain" ? `${change.agents.length} more agent${change.agents.length === 1 ? "" : "s"}` : `${change.agents.length} agent${change.agents.length === 1 ? "" : "s"} not included`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <AvatarStack agents={change.agents.map((row) => ({ id: row.agent as never, label: row.name }))} />
            <span className="text-muted-foreground">{change.agents.map((row) => row.name).join(", ")}</span>
          </div>
        </div>
      </li>
    );
  if (change.kind === "features")
    return (
      <li className={tone}>
        <Mark direction={direction} />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-strong">{includedView ? "Features" : change.direction === "gain" ? "Features you add" : "Features not included"}</p>
          <p className="mt-0.5 text-muted-foreground">{change.names.join(", ")}</p>
        </div>
      </li>
    );
  return (
    <li className={tone}>
      <Mark direction={direction} />
      <p className="min-w-0 flex-1 font-medium text-strong">
        {change.label}
        {change.soon ? <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Coming soon</span> : null}
      </p>
      <p className="flex shrink-0 items-center gap-1.5 tabular-nums">
        {change.from !== null && !includedView && change.direction !== "same" ? (
          <>
            <span className="text-muted-foreground">{n(change.from)}</span>
            <ArrowRight className="size-3.5 text-muted-foreground" aria-label="to" />
          </>
        ) : null}
        <span className="font-semibold text-strong">{n(change.to)}</span>
      </p>
    </li>
  );
}

export function PlanChanges({ title, changes, includedView = false }: { title: string; changes: Change[]; includedView?: boolean }) {
  if (!changes.length) return null;
  return (
    <div className="grid gap-2">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
      <ul className="grid gap-2">
        {changes.map((change, index) => (
          <Row key={`${change.kind}-${index}`} change={change} includedView={includedView} />
        ))}
      </ul>
    </div>
  );
}
