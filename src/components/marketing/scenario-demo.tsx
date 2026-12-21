"use client";

/**
 * The homepage walkthrough: the page's one interactive stage. A visitor picks a message and sees what Selestial did
 * with it: the customer's or cleaner's message, the action being taken, and its result. The checks, every step and
 * the handoffs stay one tap away under "See what was checked".
 *
 * - Three examples are visible choices (DEMO.featured); the rest are under "More examples". Every scenario id, step,
 *   control and permission reference in scenarios.ts is kept.
 * - It opens on the Oak Street call-out, the same visit as the hero picture.
 * - It is first drawn complete, so the whole example reads without animation or JavaScript.
 * - It starts playing the first time it scrolls into view (not for reduced motion), pauses when it leaves the
 *   screen, and resumes when it comes back. Play, pause, previous, next and replay are always available.
 * - It is a script: it imports no backend and calls nothing (scenario-demo.test.tsx).
 */
import { useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useMemo, useReducer, useRef, type KeyboardEvent } from "react";

import { ArrowRight, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock, Hand, Loader2, Pause, Play, RotateCcw } from "@/components/icons";
import { AvailabilityBadge, EvidenceChips, HandoffTrail, OutputFrame, OwnerDecisionCard, TaskProgress, panelLabel } from "@/components/marketing/agentic";
import { ScenarioOutput } from "@/components/marketing/scenario-outputs";
import { DispatchBoard, Face, SalesThread } from "@/components/marketing/showcase";
import { agentPagePath } from "@/lib/marketing/agent-pages";
import { agentName } from "@/lib/marketing/agents";
import { availabilityOf } from "@/lib/marketing/catalog";
import { DEMO, EXAMPLE_RECORDS } from "@/lib/marketing/content";
import { demoReducer, initialDemoState, stepDelay, stepStatus } from "@/lib/marketing/demo-state";
import { SCENARIOS, trailOf, type Scenario } from "@/lib/marketing/scenarios";
import { cn } from "@/lib/utils";

const TOTALS = SCENARIOS.map((scenario) => scenario.steps.length);
const reducer = demoReducer(TOTALS);

/** Where each visible choice sits in SCENARIOS, and which scenarios are under "More examples". */
export const FEATURED = DEMO.featured.map((item) => ({ ...item, index: SCENARIOS.findIndex((scenario) => scenario.id === item.id) }));
export const MORE = SCENARIOS.map((scenario, index) => ({ id: scenario.id, label: scenario.tab, index })).filter((item) => !FEATURED.some((featured) => featured.index === item.index));
export const DEFAULT_SCENARIO = FEATURED[0].index;

const control =
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] disabled:pointer-events-none disabled:opacity-50 sm:h-9";

const NOW_ICON = { done: CheckCircle2, working: Loader2, waiting: Clock, owner: Hand, pending: Clock } as const;
const NOW_WORD = { done: "Done", working: "Working", waiting: "Waiting", owner: "Needs you", pending: "Next" } as const;

/** The Dispatch board and the Sales thread draw each step themselves, so they show from the first step. */
const stagesItself = (scenario: Scenario) => scenario.output.kind === "assignment" || scenario.id === "inquiry";

/** The result, drawn as the product illustration where there is one. */
function Result({ scenario, cursor }: { scenario: Scenario; cursor: number }) {
  if (scenario.output.kind === "assignment") return <DispatchBoard visit={scenario.output.visit} address={scenario.output.address} candidates={scenario.output.candidates} cursor={cursor} />;
  if (scenario.id === "inquiry") return <SalesThread ask={scenario.incoming.text} from={scenario.incoming.from.split(" · ")[0]} cursor={cursor} />;
  return <ScenarioOutput output={scenario.output} cursor={cursor} />;
}

export function ScenarioDemo() {
  const [state, dispatch] = useReducer(reducer, TOTALS, (totals) => initialDemoState(totals, DEFAULT_SCENARIO));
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

  // The visible tabs: the featured three, plus the example chosen under "More examples" while it is shown.
  const extra = MORE.find((item) => item.index === state.scenario);
  const visible = extra ? [...FEATURED, extra] : FEATURED;

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, position: number) => {
    const last = visible.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (position === last ? 0 : position + 1) : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (position === 0 ? last : position - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    tabs.current[target]?.focus();
    select(visible[target].index);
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

  const nowIndex = Math.min(cursor, total - 1);
  const now = scenario.steps[nowIndex];
  const nowStatus = complete ? "done" : stepStatus(nowIndex, cursor, now.kind);
  const NowIcon = NOW_ICON[nowStatus];
  const usedNow = complete ? [] : (now.uses ?? []);
  const status = [...scenario.statuses].reverse().find((entry) => cursor > entry.after) ?? null;
  const { trail, positions } = trailOf(scenario);
  const activeAgent = complete ? trail.length : positions[cursor];
  const decision = scenario.steps.findIndex((step) => step.kind === "owner");
  const availability = availabilityOf(scenario.lead);
  const tall = scenario.output.kind === "assignment" ? "min-h-[30rem]" : scenario.output.kind === "quote" ? "min-h-[19rem]" : "min-h-[22rem]";

  return (
    <div ref={root} className="grid gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div role="tablist" aria-label={DEMO.scenarioLabel} className="flex flex-wrap gap-2">
          {visible.map((item, position) => {
            const selected = item.index === state.scenario;
            const lead = SCENARIOS[item.index].lead;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  tabs.current[position] = node;
                }}
                id={`${base}-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`${base}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => select(item.index)}
                onKeyDown={(event) => onTabKey(event, position)}
                data-scenario={item.id}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-full border py-1.5 pr-4 pl-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] motion-reduce:transition-none",
                  selected ? "border-[#6838ef]/60 bg-[#EEE8FF] text-strong" : "border-[#E4E0EE] bg-white text-[#4d4862] hover:text-strong",
                )}
              >
                <Face agent={lead} size="sm" />
                {item.label}
              </button>
            );
          })}
        </div>
        <label className="relative inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[#4d4862]">
          <span>{DEMO.more}</span>
          <span className="relative">
            <select
              value={extra ? extra.id : ""}
              onChange={(event) => {
                const item = MORE.find((entry) => entry.id === event.target.value);
                if (item) select(item.index);
              }}
              className="h-11 cursor-pointer appearance-none rounded-lg border border-[#E4E0EE] bg-white py-0 pr-9 pl-3 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] sm:h-10"
            >
              <option value="" disabled>
                {DEMO.moreHint}
              </option>
              {MORE.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#6b6580]" />
          </span>
        </label>
      </div>

      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${scenario.id}`} className="overflow-hidden rounded-[22px] bg-white shadow-[0_30px_70px_-46px_rgba(33,26,53,0.45)] ring-1 ring-[#100D1C]/[0.07]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEEAF7] px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="font-heading text-lg tracking-tight text-strong">{scenario.title}</h3>
            <span className="rounded-md border border-[#E4E0EE] px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.1em] text-[#6b6580] uppercase">{EXAMPLE_RECORDS}</span>
            {availability.kind !== "included" ? <AvailabilityBadge availability={availability} /> : null}
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" className={cn(control, "w-11 px-0 sm:w-9")} onClick={() => dispatch({ type: "previous" })} disabled={cursor === 0} aria-label={DEMO.controls.previous}>
              <ChevronLeft className="size-4" aria-hidden />
            </button>
            <button type="button" className={cn(control, "min-w-[6.5rem]")} onClick={() => (playing ? dispatch({ type: "pause" }) : dispatch({ type: "play" }))} aria-pressed={playing}>
              {playing ? <Pause className="size-4" aria-hidden /> : complete ? <RotateCcw className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              {playing ? DEMO.controls.pause : complete ? DEMO.controls.replay : DEMO.controls.play}
            </button>
            <button type="button" className={cn(control, "w-11 px-0 sm:w-9")} onClick={() => dispatch({ type: "next" })} disabled={complete} aria-label={DEMO.controls.next}>
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3 border-b border-[#EEEAF7] px-4 py-2 sm:px-6">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#F1EFF6]" aria-hidden>
            <div className="h-full rounded-full bg-[#6838ef] transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${(cursor / total) * 100}%` }} />
          </div>
          <p className="shrink-0 text-xs font-medium text-[#5E5872] tabular-nums" aria-live={playing ? "off" : "polite"}>
            {complete ? DEMO.outcome : DEMO.stepOf(cursor + 1, total)}
          </p>
        </div>

        <div className="grid lg:grid-cols-12">
          {/* The message, and the one thing being done with it. */}
          <div className="grid content-start gap-5 border-b border-[#EEEAF7] p-4 sm:p-6 lg:col-span-5 lg:border-r lg:border-b-0">
            <section aria-label={DEMO.panels.incoming}>
              <p className={panelLabel}>{DEMO.panels.incoming}</p>
              <p className="mt-1.5 text-xs text-[#5E5872]">
                {scenario.incoming.channel} · {scenario.incoming.from}
              </p>
              <p className="mt-2 rounded-2xl rounded-tl-md bg-[#F1EFF6] px-4 py-3 text-[17px] leading-relaxed text-strong">{scenario.incoming.text}</p>
            </section>
            <section aria-label={DEMO.panels.now}>
              <p className={panelLabel}>{DEMO.panels.now}</p>
              <div className={cn("mt-2 flex items-start gap-3 rounded-xl border p-3.5 transition-colors duration-300 motion-reduce:transition-none", nowStatus === "owner" ? "border-amber-300 bg-amber-50/70" : nowStatus === "done" ? "border-emerald-200 bg-emerald-50/50" : "border-[#6838ef]/30 bg-[#F7F4FF]")}>
                <Face agent={now.agent} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 text-xs font-medium text-[#4d4862]">
                    {agentName(now.agent)}
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <NowIcon className={cn("size-3.5", nowStatus === "working" && playing && "motion-safe:animate-spin")} aria-hidden />
                      {NOW_WORD[nowStatus]}
                    </span>
                  </p>
                  <p className="mt-1 text-[15px] leading-snug font-medium text-strong">{now.text}</p>
                  {now.kind === "owner" && now.why ? <p className="mt-1 text-[13px] text-[#5E5872]">{now.why}</p> : null}
                </div>
              </div>
            </section>
            {decision >= 0 ? <OwnerDecisionCard agent={scenario.steps[decision].agent} title={scenario.steps[decision].text} why={scenario.steps[decision].why ?? ""} decided={cursor > decision} /> : null}
          </div>

          {/* Its result. */}
          <div className="bg-[#FBFAFE] p-4 sm:p-6 lg:col-span-7">
            <OutputFrame title={DEMO.panels.output} status={stagesItself(scenario) ? undefined : status} ready={stagesItself(scenario) || cursor > scenario.outputAt} placeholder={DEMO.waiting} minHeight={tall}>
              <Result scenario={scenario} cursor={cursor} />
            </OutputFrame>
          </div>
        </div>

        <details className="group/checked border-t border-[#EEEAF7]">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-[#5126c7] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#6838ef] sm:px-6 [&::-webkit-details-marker]:hidden">
            {DEMO.details}
            <ChevronDown aria-hidden className="size-4 transition-transform group-open/checked:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="grid gap-6 px-4 pb-6 sm:px-6 lg:grid-cols-12">
            <div className="grid content-start gap-5 lg:col-span-7">
              <section aria-label={DEMO.panels.context}>
                <p className={panelLabel}>{DEMO.panels.context}</p>
                <EvidenceChips key={scenario.id} items={scenario.context} active={usedNow} className="mt-2" />
              </section>
              <section aria-label={DEMO.panels.steps}>
                <p className={panelLabel}>{DEMO.panels.steps}</p>
                <TaskProgress steps={steps} animate={playing} className="mt-2" />
              </section>
            </div>
            <div className="grid content-start gap-5 lg:col-span-5">
              {trail.length > 1 ? (
                <section aria-label={DEMO.panels.handoffs}>
                  <p className={panelLabel}>{DEMO.panels.handoffs}</p>
                  <HandoffTrail className="mt-3" orientation="vertical" animate={playing} active={activeAgent} steps={trail} />
                </section>
              ) : null}
              {scenario.output.kind === "quote" ? (
                <section aria-label={DEMO.panels.quote}>
                  <p className={panelLabel}>{DEMO.panels.quote}</p>
                  <div className="mt-3">
                    <ScenarioOutput output={scenario.output} cursor={cursor} />
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </details>

        <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-t border-[#EEEAF7] px-4 py-3 sm:px-6">
          <p className={cn("max-w-3xl text-sm leading-relaxed transition-opacity duration-300 motion-reduce:transition-none", complete ? "text-strong" : "text-[#5E5872]")}>
            <span className="font-semibold">{DEMO.outcome}: </span>
            {complete ? scenario.outcome : "shows here when the last step finishes."}
          </p>
          <Link href={agentPagePath(scenario.lead)} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded text-sm font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            How {agentName(scenario.lead)} works
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
    </div>
  );
}
