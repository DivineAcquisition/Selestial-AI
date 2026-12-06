"use client";

/**
 * The homepage demonstration. A visitor picks a situation and watches it handled step by step: what came in,
 * the business information used, each action, any handoff or decision, and the resulting record.
 *
 * - It is first drawn complete, so the whole example reads without animation or JavaScript.
 * - It starts playing the first time it scrolls into view (not for reduced motion), pauses when it leaves the
 *   screen, and resumes when it comes back. Play, pause, previous, next and replay are always available.
 * - Every step and the output frame are always drawn, so nothing on the page moves while it plays.
 * - It is a script: it imports no backend and calls nothing (scenario-demo.test.tsx).
 */
import { useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useMemo, useReducer, useRef, type KeyboardEvent } from "react";

import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { AvailabilityBadge, EvidenceChips, HandoffTrail, OutputFrame, OwnerDecisionCard, TaskProgress, panelLabel } from "@/components/marketing/agentic";
import { ScenarioOutput } from "@/components/marketing/scenario-outputs";
import { Badge } from "@/components/ui/badge";
import { agentPagePath } from "@/lib/marketing/agent-pages";
import { agentName } from "@/lib/marketing/agents";
import { availabilityOf } from "@/lib/marketing/catalog";
import { DEMO, EXAMPLE_RECORDS } from "@/lib/marketing/content";
import { demoReducer, initialDemoState, stepDelay, stepStatus } from "@/lib/marketing/demo-state";
import { SCENARIOS, trailOf } from "@/lib/marketing/scenarios";
import { cn } from "@/lib/utils";

const TOTALS = SCENARIOS.map((scenario) => scenario.steps.length);
const reducer = demoReducer(TOTALS);

const control =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:pointer-events-none disabled:opacity-50";

export function ScenarioDemo() {
  const [state, dispatch] = useReducer(reducer, TOTALS, (totals) => initialDemoState(totals));
  const reduce = useReducedMotion() ?? true;
  const root = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const resume = useRef(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();

  const scenario = SCENARIOS[state.scenario];
  const total = scenario.steps.length;
  const { cursor, playing } = state;
  const complete = cursor >= total;

  const playingRef = useRef(playing);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  // Start the first time the demo is on screen; pause off screen and pick up again on return.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (!started.current) {
            started.current = true;
            if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) dispatch({ type: "replay", autoplay: true });
          } else if (resume.current) {
            resume.current = false;
            dispatch({ type: "play" });
          }
        } else if (playingRef.current) {
          resume.current = true;
          dispatch({ type: "pause" });
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // One step at a time while playing.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => dispatch({ type: "tick" }), cursor === 0 ? 700 : stepDelay(scenario.steps[cursor - 1]));
    return () => window.clearTimeout(timer);
  }, [cursor, playing, scenario]);

  const select = (index: number) => {
    started.current = true;
    resume.current = false;
    dispatch({ type: "select", scenario: index, autoplay: !reduce });
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = SCENARIOS.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1) : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    tabs.current[target]?.focus();
    select(target);
  };

  const steps = useMemo(
    () =>
      scenario.steps.map((step, index) => ({
        id: `${scenario.id}-${index}`,
        label: step.text,
        agent: scenario.steps.some((other) => other.agent !== scenario.lead) ? step.agent : undefined,
        status: stepStatus(index, cursor, step.kind),
        note: step.kind === "owner" ? step.why : step.handoffTo ? `Handed to ${agentName(step.handoffTo)}` : undefined,
        doneLabel: step.kind === "owner" ? "You decided" : undefined,
      })),
    [cursor, scenario],
  );

  const current = scenario.steps[Math.min(cursor, total - 1)];
  const usedNow = complete ? [] : (current.uses ?? []);
  const status = [...scenario.statuses].reverse().find((entry) => cursor > entry.after) ?? null;
  const { trail, positions } = trailOf(scenario);
  const activeAgent = complete ? trail.length : positions[cursor];
  const decision = scenario.steps.findIndex((step) => step.kind === "owner");
  const availability = availabilityOf(scenario.lead);

  return (
    <div ref={root} className="grid gap-4">
      <div role="tablist" aria-label={DEMO.scenarioLabel} className="flex flex-wrap gap-2">
        {SCENARIOS.map((item, index) => {
          const selected = index === state.scenario;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabs.current[index] = node;
              }}
              id={`${base}-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${base}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(index)}
              onKeyDown={(event) => onTabKey(event, index)}
              className={cn(
                "flex min-h-10 items-center gap-2 rounded-lg border py-1.5 pr-3.5 pl-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]",
                selected ? "border-[#6838ef]/60 bg-[#eee8ff] text-strong" : "border-border bg-card text-muted-foreground hover:text-strong",
              )}
            >
              <AgentMark id={item.lead} size="sm" />
              {item.tab}
            </button>
          );
        })}
      </div>

      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${scenario.id}`} className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_24px_60px_-36px_rgba(33,26,53,0.35)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-heading text-lg tracking-tight text-strong">{scenario.title}</h3>
              <Badge variant="outline" size="sm">
                {EXAMPLE_RECORDS}
              </Badge>
              {availability.kind !== "included" ? <AvailabilityBadge availability={availability} /> : null}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" className={cn(control, "w-9 px-0")} onClick={() => dispatch({ type: "previous" })} disabled={cursor === 0} aria-label={DEMO.controls.previous}>
              <ChevronLeft className="size-4" aria-hidden />
            </button>
            <button type="button" className={cn(control, "min-w-[6.5rem]")} onClick={() => (playing ? dispatch({ type: "pause" }) : dispatch({ type: "play" }))} aria-pressed={playing}>
              {playing ? <Pause className="size-4" aria-hidden /> : complete ? <RotateCcw className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              {playing ? DEMO.controls.pause : complete ? DEMO.controls.replay : DEMO.controls.play}
            </button>
            <button type="button" className={cn(control, "w-9 px-0")} onClick={() => dispatch({ type: "next" })} disabled={complete} aria-label={DEMO.controls.next}>
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3 border-b border-border px-4 py-2 sm:px-5">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-[#6838ef] transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${(cursor / total) * 100}%` }} />
          </div>
          <p className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums" aria-live={playing ? "off" : "polite"}>
            {complete ? DEMO.outcome : DEMO.stepOf(cursor + 1, total)}
          </p>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          <div className="grid content-start gap-5 border-b border-border p-4 sm:p-5 lg:border-r lg:border-b-0">
            <section aria-label={DEMO.panels.incoming}>
              <p className={panelLabel}>{DEMO.panels.incoming}</p>
              <div className="mt-2 rounded-xl border border-border bg-background p-3.5">
                <p className="text-xs text-muted-foreground">
                  {scenario.incoming.channel} · {scenario.incoming.from}
                </p>
                <p className="mt-1 text-[15px] leading-relaxed text-strong">{scenario.incoming.text}</p>
              </div>
            </section>
            <section aria-label={DEMO.panels.context}>
              <p className={panelLabel}>{DEMO.panels.context}</p>
              <EvidenceChips key={scenario.id} items={scenario.context} active={usedNow} className="mt-2" />
            </section>
            <section aria-label={DEMO.panels.steps}>
              <p className={panelLabel}>{DEMO.panels.steps}</p>
              <TaskProgress steps={steps} animate={playing} className="mt-2" />
            </section>
          </div>

          <div className="grid content-start gap-4 p-4 sm:p-5">
            {trail.length > 1 ? (
              <section aria-label="Handoffs">
                <p className={panelLabel}>Handoffs</p>
                <HandoffTrail className="mt-3" orientation="vertical" animate={playing} active={activeAgent} steps={trail} />
              </section>
            ) : null}
            <OutputFrame title={DEMO.panels.output} status={status} ready={cursor > scenario.outputAt} placeholder={DEMO.waiting} minHeight={trail.length > 1 ? "min-h-[20rem]" : "min-h-[27rem]"}>
              <ScenarioOutput output={scenario.output} cursor={cursor} />
            </OutputFrame>
            {decision >= 0 ? <OwnerDecisionCard agent={scenario.steps[decision].agent} title={scenario.steps[decision].text} why={scenario.steps[decision].why ?? ""} decided={cursor > decision} /> : null}
          </div>
        </div>

        <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-t border-border bg-background/60 px-4 py-3 sm:px-5">
          <p className={cn("max-w-3xl text-sm leading-relaxed transition-opacity duration-300 motion-reduce:transition-none", complete ? "text-strong" : "text-muted-foreground")}>
            <span className="font-medium">{DEMO.outcome}: </span>
            {complete ? scenario.outcome : "plays out as the steps finish."}
          </p>
          <Link href={agentPagePath(scenario.lead)} className="inline-flex shrink-0 items-center gap-1.5 rounded text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            How <AgentName id={scenario.lead} className="font-medium text-[#5126c7]" /> works
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
    </div>
  );
}
