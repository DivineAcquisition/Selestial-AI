"use client";

/**
 * The hero picture: three records an owner might open to. One handled, one being carried forward, one decision
 * that needs them. Once it is on screen, the decision plays out a single time: the owner picks "Offer 10%" and the
 * record shows what Sales did next. The server draws the waiting state, so the picture reads without JavaScript;
 * with reduced motion it stays there. Every name, time and price is made up.
 */
import { useEffect, useRef, useState } from "react";

import { CheckCircle2, Hand, Loader2, RotateCcw, type LucideIcon } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { EXAMPLE_RECORDS, HOME_SCREEN } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

type RecordState = (typeof HOME_SCREEN.records)[number]["state"];
/** The decision record's moment: waiting for the owner, the owner's choice pressed, done. */
export type DecisionPhase = "waiting" | "choosing" | "approved";

const STATE: Record<RecordState, { icon: LucideIcon; variant: NonNullable<BadgeProps["variant"]>; frame: string }> = {
  handled: { icon: CheckCircle2, variant: "success", frame: "border-border" },
  working: { icon: Loader2, variant: "info", frame: "border-border" },
  decision: { icon: Hand, variant: "warning", frame: "border-warning/50" },
};

const WAIT_MS = 2400;
const PRESS_MS = 700;

export function HomeScreen() {
  const [phase, setPhase] = useState<DecisionPhase>("waiting");
  const [run, setRun] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  // Play once when the picture is on screen; never under reduced motion.
  useEffect(() => {
    const node = root.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timers: number[] = [];
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        timers = [window.setTimeout(() => setPhase("choosing"), WAIT_MS), window.setTimeout(() => setPhase("approved"), WAIT_MS + PRESS_MS)];
      },
      { threshold: 0.5 },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [run]);

  const replay = () => {
    setPhase("waiting");
    setRun((value) => value + 1);
  };

  return (
    <div ref={root} className="rounded-2xl border border-border bg-card p-4 shadow-[0_30px_70px_-40px_rgba(81,38,199,0.45)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-strong">
          {HOME_SCREEN.title} <span className="font-normal text-muted-foreground">· {HOME_SCREEN.company}</span>
        </p>
        <Badge variant="outline" size="sm">
          {EXAMPLE_RECORDS}
        </Badge>
      </div>
      <ol className="mt-4 grid gap-3">
        {HOME_SCREEN.records.map((record) => (
          <RecordCard key={record.state} record={record} phase={phase} onReplay={replay} />
        ))}
      </ol>
      <p className="sr-only" aria-live="polite">
        {phase === "approved" ? HOME_SCREEN.approved.live : ""}
      </p>
    </div>
  );
}

function RecordCard({ record, phase, onReplay }: { record: (typeof HOME_SCREEN.records)[number]; phase: DecisionPhase; onReplay: () => void }) {
  const decided = record.state === "decision" && phase === "approved";
  const state = decided ? { icon: CheckCircle2, variant: "success" as const, frame: "border-success/40" } : STATE[record.state];
  const Icon = state.icon;
  const words = decided ? HOME_SCREEN.approved : record;
  return (
    <li className={cn("rounded-xl border bg-background p-3.5 transition-colors duration-500 motion-reduce:transition-none sm:p-4", state.frame)}>
      <div className="flex items-center justify-between gap-3">
        <Badge variant={state.variant} size="sm">
          <Icon aria-hidden className={record.state === "working" ? "motion-safe:animate-[spin_2.4s_linear_infinite]" : undefined} />
          {words.label}
        </Badge>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <AgentMark id={record.agent} size="sm" />
          <AgentName id={record.agent} className="text-xs" />
        </span>
      </div>
      <p className="mt-2.5 text-[15px] font-medium leading-snug text-strong">{record.title}</p>
      {/* The detail keeps its height across the change, so nothing below moves. */}
      <div className="mt-1 grid">
        <p className={cn("col-start-1 row-start-1 text-sm leading-relaxed text-muted-foreground transition-opacity duration-300 motion-reduce:transition-none", decided && "opacity-0")} aria-hidden={decided}>
          {record.detail}
        </p>
        {record.state === "decision" ? (
          <p className={cn("col-start-1 row-start-1 text-sm leading-relaxed text-strong transition-opacity duration-300 motion-reduce:transition-none", !decided && "opacity-0")} aria-hidden={!decided}>
            {HOME_SCREEN.approved.detail}
          </p>
        ) : null}
      </div>
      {"options" in record ? (
        <div className="mt-3 flex flex-wrap items-center gap-2" aria-hidden>
          {record.options.map((option, index) => (
            <span
              key={option}
              className={cn(
                "inline-flex h-8 items-center rounded-lg border px-3 text-xs font-medium transition-[transform,box-shadow,opacity] duration-200 motion-reduce:transition-none",
                index === 0 ? "border-[#3f1d9e]/45 bg-[#6838ef] text-white" : "border-border bg-card text-strong",
                index === 0 && phase === "choosing" && "scale-95 ring-4 ring-[#6838ef]/25",
                index === 0 && decided && "ring-2 ring-[#6838ef]/30",
                index !== 0 && decided && "opacity-40",
              )}
            >
              {index === 0 && decided ? <CheckCircle2 className="mr-1.5 size-3.5" aria-hidden /> : null}
              {option}
            </span>
          ))}
        </div>
      ) : null}
      <div className="mt-2.5 flex min-h-6 items-center justify-between gap-2">
        <p className="text-xs font-medium text-strong">{decided ? HOME_SCREEN.approved.meta : record.meta}</p>
        {decided ? (
          <button type="button" onClick={onReplay} className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            <RotateCcw className="size-3" aria-hidden />
            {HOME_SCREEN.approved.replay}
          </button>
        ) : null}
      </div>
    </li>
  );
}
