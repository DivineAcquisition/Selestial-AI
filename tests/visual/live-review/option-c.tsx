/**
 * C · Expandable live timeline. A small glass card floats at the right edge and shows the job as a line through time:
 * what was recorded above "now", what is expected below it. "Expand details" grows the same card into a full-height
 * panel with every tool and the evidence. Small, it blocks nothing; grown, it is a dialog and says so.
 */
import { useEffect, useLayoutEffect, useRef } from "react";

import { Maximize, Minimize } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { ahead, type Step, type VisitDetail } from "./data";
import { cover } from "./mocks/maps";
import { addressWords, CloseButton, CrewList, Exception, onSite, OpenRecord, PrimaryAction, serviceTime, showIssue, StateWord, Steps, TabBody, Tabs, TaskBar, time, useInertBehind, windowWords, type PanelProps } from "./parts";
import type { Tab } from "./store";

type Props = PanelProps & { expanded: boolean; onExpanded: (expanded: boolean) => void; tab: Tab; onTab: (tab: Tab) => void; phone: boolean; quiet: boolean };

export function TimelineCard({ data, now, position, onClose, expanded, onExpanded, tab, onTab, phone, quiet }: Props) {
  const card = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const opens = useRef<HTMLButtonElement>(null);
  const was = useRef(expanded);
  const visit = data.row;
  const shownTab: Tab = tab === "activity" ? "visit" : tab;

  // Grown, everything behind it is inert, so there is one place the keyboard can be. Small, the page is live again.
  useInertBehind(expanded);
  useEffect(() => {
    if (was.current !== expanded && !quiet) (phone && !expanded ? opens : toggle).current?.focus({ preventScroll: true });
    was.current = expanded;
  }, [expanded, quiet, phone]);
  // The map keeps a selected pin out from under the card.
  useLayoutEffect(() => {
    Object.assign(cover, expanded ? { right: 0, bottom: 0 } : phone ? { right: 0, bottom: 290 } : { right: 392, bottom: 0 });
    return () => void Object.assign(cover, { right: 0, bottom: 0 });
  }, [expanded, phone]);

  return (
    <>
      <div aria-hidden onClick={() => onExpanded(false)} className={cn("fixed inset-0 z-modal bg-[var(--scrim)] transition-opacity duration-[220ms] motion-reduce:transition-none", expanded ? "opacity-100" : "pointer-events-none opacity-0")} />
      <section
        ref={card}
        role={expanded ? "dialog" : "complementary"}
        aria-modal={expanded || undefined}
        aria-label={`Visit details: ${visit.customer}`}
        data-timeline-card={expanded ? "expanded" : "compact"}
        onKeyDown={(event) => {
          // Small, the page's own Escape closes it (./workspace.tsx).
          if (event.key !== "Escape" || !expanded) return;
          event.stopPropagation();
          onExpanded(false);
        }}
        className={cn(
          "fixed z-modal flex flex-col overflow-clip border border-line-strong/60 bg-card/92 text-foreground backdrop-blur-xl transition-[width,top,height,border-radius] duration-[220ms] ease-enter motion-safe:animate-in motion-safe:slide-in-from-right-8 motion-safe:fade-in motion-reduce:transition-none",
          phone
            ? cn("inset-x-0 bottom-0 w-full shadow-[0_-18px_44px_-22px_rgb(39_19_86/0.45)]", expanded ? "top-0 h-dvh rounded-none" : "top-[calc(100dvh-22rem)] h-[22rem] rounded-t-2xl")
            : cn("right-0 shadow-[-22px_10px_54px_-20px_rgb(39_19_86/0.42)]", expanded ? "top-0 h-dvh w-[min(56rem,calc(100vw-3rem))] rounded-none" : "top-[calc(var(--app-chrome-height)+0.75rem)] h-[min(42rem,calc(100dvh-var(--app-chrome-height)-1.5rem))] w-[23.75rem] rounded-l-2xl border-r-0"),
        )}
      >
        <header className={cn("shrink-0 border-b border-line-subtle px-4 pb-3", phone && !expanded ? "pt-1.5" : "pt-2.5")}>
          {phone && !expanded ? <span aria-hidden className="mx-auto mb-1 block h-1 w-9 rounded-full bg-line-strong" /> : null}
          <div className="-mx-1.5 flex items-center justify-between">
            <Steps position={position} />
            <div className="flex items-center gap-1">
              <Button ref={toggle} variant={expanded ? "outline" : "ghost"} size="xs" aria-expanded={expanded} onClick={() => onExpanded(!expanded)} className={cn(phone && !expanded && "hidden")}>
                {expanded ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
                {expanded ? "Back to the map" : "Expand details"}
              </Button>
              <CloseButton onClose={onClose} />
            </div>
          </div>
          <div className="mt-0.5 flex items-baseline justify-between gap-3">
            <h2 className="truncate font-heading text-lg leading-6 font-semibold tracking-tight text-strong">{visit.customer}</h2>
            <StateWord visit={visit} className="shrink-0" />
          </div>
          <p className="truncate text-sm text-fg-secondary tabular-nums">
            {visit.serviceType}, {serviceTime(visit)}
            {expanded ? ` · ${addressWords(data).join(", ")} · arrive ${windowWords(visit).replace(/^At/, "at")}` : ""}
          </p>
          {expanded || phone ? null : <p className="truncate text-sm text-fg-secondary tabular-nums">{visit.field.street} · arrive {windowWords(visit).replace(/^At/, "at")}</p>}
        </header>

        <div className={cn("min-h-0 flex-1", expanded && !phone ? "grid grid-cols-[23.75rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]" : "flex flex-col")}>
          <div className={cn("flex min-h-0 flex-col", expanded && !phone ? "border-r border-line-subtle" : expanded ? "shrink-0" : "flex-1")}>
            <div className="shrink-0 grid gap-3 px-4 py-3" key={visit.jobId}>
              <Exception visit={visit} compact />
              <dl className="grid grid-cols-2 gap-4">
                <div className="grid content-start gap-1.5">
                  <dt className="text-xs text-muted-foreground">Crew</dt>
                  <dd className="flex items-center gap-2 text-sm font-semibold text-strong tabular-nums">
                    <span aria-hidden className="flex gap-1">
                      {visit.crew.map((m) => (
                        <span key={m.assignmentId} className={cn("size-2.5 rounded-full", m.completion ? "bg-success" : m.checkedInAt !== null ? "bg-brand-500" : m.late ? "border-[1.5px] border-dashed border-warning" : "border-[1.5px] border-line-field")} />
                      ))}
                      {Array.from({ length: visit.openPlaces }, (_, i) => (
                        <span key={i} className="size-2.5 rounded-full border-[1.5px] border-dashed border-destructive" />
                      ))}
                    </span>
                    {onSite(visit)}
                  </dd>
                </div>
                <div className="grid content-start gap-1.5">
                  <dt className="text-xs text-muted-foreground">Checklist</dt>
                  <dd className="grid gap-1.5 text-sm font-semibold text-strong tabular-nums">
                    {visit.checklist.done} of {visit.checklist.total} tasks
                    <TaskBar visit={visit} label={false} />
                  </dd>
                </div>
              </dl>
              {phone && !expanded ? null : (
                <div className="flex flex-wrap items-center gap-2 empty:hidden">
                  <PrimaryAction
                    visit={visit}
                    onSection={(to, focus) => {
                      onTab(to);
                      onExpanded(true);
                      if (focus) setTimeout(() => showIssue(body.current), 240);
                    }}
                  />
                </div>
              )}
            </div>
            {phone ? null : (
              <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line-subtle px-4 py-3" data-timeline-scroll style={{ maskImage: "linear-gradient(to bottom, #000 calc(100% - 2rem), transparent)" }} key={`${visit.jobId}-line`}>
                <Timeline data={data} now={now} />
              </div>
            )}
            {phone && !expanded ? (
              <div className="mt-auto flex items-center gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <Button ref={opens} variant="primary" className="flex-1" aria-expanded={false} onClick={() => onExpanded(true)}>
                  Expand details
                </Button>
              </div>
            ) : null}
          </div>

          {expanded ? (
            <div ref={body} data-panel-scroll className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-card" key={`${visit.jobId}-tools`}>
              {phone ? (
                <div className="border-t border-line-subtle px-4 py-3">
                  <Timeline data={data} now={now} />
                </div>
              ) : null}
              <section className="border-b border-line-subtle px-4 pt-3 pb-2 sm:px-5">
                <h3 className="text-sm font-semibold text-strong">Crew</h3>
                <CrewList visit={visit} now={now} dense />
              </section>
              <Tabs tab={shownTab} onTab={onTab} only={["visit", "progress", "quality"]} className="sticky top-0 z-10 bg-card px-2 sm:px-3" />
              <div role="tabpanel" className="px-4 py-4 sm:px-5">
                <TabBody tab={shownTab} data={data} now={now} />
              </div>
              <div className="px-4 pb-6 sm:px-5">
                <OpenRecord visit={visit} />
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}

/** One line of the day. Above "now" is the record; below it is what is expected, drawn hollow and dashed so neither reads as the other. */
function Timeline({ data, now }: { data: VisitDetail; now: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const events = [...data.activity].sort((a, b) => a.at - b.at);
  const today = events.filter((e) => e.at >= now - 12 * 3_600_000);
  const before = events.length - today.length;
  const steps = data.row.field.dims.execution === "completed" ? [] : ahead(data.row, now);
  const count = today.length;
  // Opens with "now" in view, and an event that arrives while it is open is brought into view the same way.
  useEffect(() => {
    const box = scroller.current?.closest<HTMLElement>("[data-timeline-scroll]");
    const mark = scroller.current?.querySelector<HTMLElement>("[data-now]");
    if (box && mark) box.scrollTop = Math.max(0, mark.offsetTop - box.offsetTop - box.clientHeight * 0.55);
  }, [count]);
  const row = "relative grid grid-cols-[4.25rem_1rem_minmax(0,1fr)] gap-x-2.5 pb-3.5";
  return (
    <div ref={scroller} className="text-sm">
      <h3 className="sr-only">Recorded events</h3>
      {before ? <p className="mb-3 pl-[5.25rem] text-xs text-muted-foreground">{before} earlier: booked, offered and accepted yesterday</p> : null}
      <ol>
        {today.map((e, i) => (
          <li key={e.id} className={cn(row, i === today.length - 1 && e.at >= now - 60_000 && "motion-safe:animate-in motion-safe:fade-in")}>
            <time className="pt-px text-right text-xs leading-5 text-muted-foreground tabular-nums">{time(e.at)}</time>
            <Dot kind="record" />
            <p className="min-w-0 leading-5 text-strong">
              <span className="font-semibold">{e.actor.label.replace(" (by link)", "")}</span> {e.text}
            </p>
          </li>
        ))}
      </ol>
      <p data-now className="relative grid grid-cols-[4.25rem_1rem_minmax(0,1fr)] items-center gap-x-2.5 pb-3.5">
        <span className="text-right text-xs font-semibold text-brand-700 tabular-nums dark:text-brand-300">{time(now)}</span>
        <span aria-hidden className="relative z-[1] mx-auto size-3 rounded-full bg-brand-500 shadow-[0_0_0_4px_rgb(104_56_239/0.18),0_0_14px_rgb(104_56_239/0.65)]" />
        <span className="flex items-center gap-2 text-xs font-semibold text-brand-700 after:h-px after:flex-1 after:bg-brand-500/30 dark:text-brand-300">Now</span>
      </p>
      {steps.length ? (
        <>
          <h3 className="sr-only">Expected next. Nothing below has happened yet.</h3>
          <ol>
            {steps.map((step, i) => (
              <Expected key={i} step={step} last={i === steps.length - 1} row={row} />
            ))}
          </ol>
        </>
      ) : (
        <p className="pl-[5.75rem] text-xs text-muted-foreground">Nothing more is expected on this visit.</p>
      )}
    </div>
  );
}

function Expected({ step, last, row }: { step: Step; last: boolean; row: string }) {
  return (
    <li className={cn(row, last && "pb-0")}>
      <span className="pt-px text-right text-xs leading-5 text-muted-foreground tabular-nums">{step.at ? time(step.at) : "Later"}</span>
      <Dot kind={last ? "end" : "expected"} />
      <p className="min-w-0 leading-5 text-fg-secondary">
        {step.words}
        <span className="block text-xs text-muted-foreground">
          {step.when}
          {step.words.startsWith(step.owner) ? "" : ` · ${step.owner}`}
        </span>
      </p>
    </li>
  );
}

function Dot({ kind }: { kind: "record" | "expected" | "end" }) {
  return (
    <span aria-hidden className="relative flex justify-center">
      {kind === "end" ? null : <span className={cn("absolute top-3 -bottom-5 w-0 border-l-2", kind === "record" ? "border-brand-500/35" : "border-dashed border-line-strong")} />}
      <span className={cn("relative z-[1] mt-1.5 size-2.5 rounded-full", kind === "record" ? "bg-brand-500" : "border-[1.5px] border-dashed border-line-field bg-card")} />
    </span>
  );
}
