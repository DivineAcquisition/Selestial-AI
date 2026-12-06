"use client";

/**
 * One customer request carried across several agents, one handoff at a time. It steps through once when it comes
 * into view (not for reduced motion), stops when it leaves the screen, and can be stepped by hand. Only the
 * connector into the active step moves; everything else holds still.
 */
import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { ChevronLeft, ChevronRight, MessageSquareText, Pause, Play } from "@/components/icons";
import { HandoffTrail, panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { COORDINATION, EXAMPLE_RECORDS } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

const STEPS = COORDINATION.steps;
/** `active` runs from 0 (first handoff in progress) to STEPS.length (all done). */
const LAST = STEPS.length;
const control =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:pointer-events-none disabled:opacity-50";

export function CoordinationMap() {
  const [active, setActive] = useState<number>(LAST);
  const [playing, setPlaying] = useState(false);
  const reduce = useReducedMotion() ?? true;
  const root = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return setPlaying(false);
        if (started.current) return;
        started.current = true;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        setActive(0);
        setPlaying(true);
      },
      { threshold: 0.3 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || active >= LAST) return;
    const timer = window.setTimeout(() => {
      setActive(active + 1);
      if (active + 1 >= LAST) setPlaying(false);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [active, playing]);

  const step = STEPS[Math.min(active, STEPS.length - 1)];
  return (
    <div ref={root} className="rounded-2xl border border-border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-xl">
          <div className="flex flex-wrap items-center gap-2">
            <p className={panelLabel}>{COORDINATION.event.label}</p>
            <Badge variant="outline" size="sm">
              {EXAMPLE_RECORDS}
            </Badge>
          </div>
          <p className="mt-2 flex items-start gap-2 font-heading text-lg tracking-tight text-strong sm:text-xl">
            <MessageSquareText className="mt-1 size-4 shrink-0 text-[#5126c7]" aria-hidden />
            {COORDINATION.event.title}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{COORDINATION.event.from}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className={cn(control, "w-9 px-0")} onClick={() => (setPlaying(false), setActive((value) => Math.max(0, value - 1)))} disabled={active === 0} aria-label={COORDINATION.controls.previous}>
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className={control}
            aria-pressed={playing}
            onClick={() => {
              if (playing) return setPlaying(false);
              if (active >= LAST) setActive(0);
              setPlaying(true);
            }}
          >
            {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            {playing ? COORDINATION.controls.pause : COORDINATION.controls.play}
          </button>
          <button type="button" className={cn(control, "w-9 px-0")} onClick={() => (setPlaying(false), setActive((value) => Math.min(LAST, value + 1)))} disabled={active === LAST} aria-label={COORDINATION.controls.next}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <HandoffTrail className="mt-6" animate={!reduce && playing} active={active} steps={STEPS.map((item) => ({ agent: item.agent, label: item.action, detail: item.detail }))} />

      <p className="sr-only" aria-live={playing ? "off" : "polite"}>
        {active >= LAST ? `All ${STEPS.length} steps done.` : `Step ${active + 1} of ${STEPS.length}: ${step.action}. ${step.detail}`}
      </p>
      <p className="mt-6 border-t border-border pt-4 text-[15px] leading-relaxed font-medium text-strong">{COORDINATION.closing}</p>
    </div>
  );
}
