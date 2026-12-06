"use client";

/**
 * The documentation's interactive demonstrations (src/lib/docs/demos.ts). Each is framed and labelled as an example
 * with fictional records; none calls Selestial. Keyboard: every control is a button; the walkthrough also moves with
 * the arrow keys while it has focus. Nothing animates for people who ask for reduced motion, and nothing plays on its
 * own.
 */
import { useId, useRef, useState } from "react";

import { recordDocSignal } from "@/app/docs-actions";
import { ArrowLeft, ArrowRight, Check, Info, RotateCcw } from "@/components/icons";
import { BEFORE_AFTER, DECISIONS, TIMELINES, WALKTHROUGHS, type DemoScreen, type Tone } from "@/lib/docs/demos";
import { cn } from "@/lib/utils";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** The frame every demonstration sits in: what it is, and that it is only an example. */
export function ExampleFrame({ title, kind, children, footer }: { title: string; kind: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(33,26,53,0.04),0_12px_32px_-20px_rgba(33,26,53,0.25)]">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-brand-950/60 px-4 py-2.5">
        <span className="text-sm font-semibold text-strong">{title}</span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/20 bg-card px-2 py-0.5 text-[11px] font-medium text-brand-300">
          <Info className="size-3.5" aria-hidden />
          {kind} · Example with fictional records
        </span>
      </figcaption>
      <div className="p-4 sm:p-5">{children}</div>
      {footer ? <div className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">{footer}</div> : null}
    </figure>
  );
}

const TONES: Record<Tone, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  brand: "border-brand-500/25 bg-brand-950 text-brand-300",
  good: "border-emerald-600/20 bg-emerald-50 text-emerald-800",
  waiting: "border-amber-600/25 bg-amber-50 text-amber-900",
};

const WHO: Record<"agent" | "you" | "outside", { label: string; className: string }> = {
  agent: { label: "Agent", className: "bg-brand-500 text-white" },
  you: { label: "You", className: "bg-[#211a35] text-white" },
  outside: { label: "Outside Selestial", className: "bg-muted text-strong" },
};

function Screen({ screen }: { screen: DemoScreen }) {
  return (
    <div className="rounded-xl border border-border bg-background p-3 sm:p-4" aria-label={`Illustration: ${screen.where}`} role="img">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{screen.where}</p>
      <p className="mt-1 text-base font-semibold text-strong">{screen.heading}</p>
      {screen.message ? (
        <div className="mt-3 max-w-md rounded-2xl rounded-tl-sm border border-border bg-card p-3 text-sm text-strong">
          <p className="mb-1 text-xs font-medium text-muted-foreground">{screen.message.from}</p>
          {screen.message.text}
        </div>
      ) : null}
      {screen.rows.length ? (
        <ul className="mt-3 grid gap-1.5">
          {screen.rows.map((row) => (
            <li key={row.label + (row.meta ?? "")} className={cn("flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm", row.focus ? "border-brand-500 ring-2 ring-brand-500/20" : "border-border")}>
              <span className="min-w-0">
                <span className="font-medium text-strong">{row.label}</span>
                {row.meta ? <span className="ml-2 text-muted-foreground">{row.meta}</span> : null}
              </span>
              {row.tag ? <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", TONES[row.tone ?? "neutral"])}>{row.tag}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {screen.buttons?.length ? (
        <div className="mt-3 flex flex-wrap gap-2" aria-hidden>
          {screen.buttons.map((button) => (
            <span key={button.label} className={cn("inline-flex h-9 items-center rounded-lg border px-3 text-sm font-medium", button.primary ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-card text-strong", button.focus && "ring-2 ring-brand-500/30 ring-offset-2 ring-offset-background")}>
              {button.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A click-through walkthrough. Finishing it is never presented as finishing the real setup. */
export function Walkthrough({ id, pageId }: { id: string; pageId?: string }) {
  const demo = WALKTHROUGHS[id];
  const [index, setIndex] = useState(0);
  const started = useRef(false);
  const completed = useRef(false);
  const live = useId();
  if (!demo) return null;
  const step = demo.steps[index];
  const last = index === demo.steps.length - 1;
  const go = (to: number) => {
    const next = Math.max(0, Math.min(demo.steps.length - 1, to));
    if (!started.current && pageId) {
      started.current = true;
      void recordDocSignal("walkthrough_started", pageId);
    }
    if (next === demo.steps.length - 1 && !completed.current && pageId) {
      completed.current = true;
      void recordDocSignal("walkthrough_completed", pageId);
    }
    setIndex(next);
  };
  return (
    <ExampleFrame title={demo.title} kind="Walkthrough" footer="A simplified illustration of the flow. Going through it changes nothing in any account; the steps on this page do the real setup.">
      <div
        tabIndex={0}
        role="group"
        aria-roledescription="walkthrough"
        aria-label={demo.title}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") go(index + 1);
          if (event.key === "ArrowLeft") go(index - 1);
        }}
        className={cn("grid gap-4 rounded-xl md:grid-cols-[220px_1fr]", focusRing)}
      >
        <ol className="grid content-start gap-1" aria-label="Steps">
          {demo.steps.map((item, i) => (
            <li key={item.title}>
              <button type="button" onClick={() => go(i)} aria-current={i === index ? "step" : undefined} className={cn("flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors", focusRing, i === index ? "bg-brand-950 font-medium text-strong" : "text-muted-foreground hover:bg-muted")}>
                <span className={cn("mt-px grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold", i < index ? "bg-brand-500 text-white" : i === index ? "border border-brand-500 text-brand-300" : "border border-border")}>{i < index ? <Check className="size-3" aria-hidden /> : i + 1}</span>
                {item.title}
              </button>
            </li>
          ))}
        </ol>
        <div className="grid content-start gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", WHO[step.who].className)}>{WHO[step.who].label}</span>
            <p id={live} aria-live="polite" className="text-sm text-strong">
              <span className="sr-only">Step {index + 1} of {demo.steps.length}: </span>
              {step.caption}
            </p>
          </div>
          <Screen screen={step.screen} />
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => go(index - 1)} disabled={index === 0} className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong disabled:opacity-40", focusRing)}>
              <ArrowLeft className="size-4" aria-hidden /> Back
            </button>
            <span className="text-xs text-muted-foreground">
              {index + 1} of {demo.steps.length}
            </span>
            {last ? (
              <button type="button" onClick={() => setIndex(0)} className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong", focusRing)}>
                <RotateCcw className="size-4" aria-hidden /> Start over
              </button>
            ) : (
              <button type="button" onClick={() => go(index + 1)} className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-500 px-3 text-sm font-medium text-white hover:bg-brand-300", focusRing)}>
                Next <ArrowRight className="size-4" aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>
    </ExampleFrame>
  );
}

export function TimelineDemo({ id }: { id: string }) {
  const demo = TIMELINES[id];
  if (!demo) return null;
  return (
    <ExampleFrame title={demo.title} kind="Activity timeline">
      <p className="mb-4 text-sm text-muted-foreground">{demo.summary}</p>
      <ol className="relative grid gap-4 border-l border-border pl-5">
        {demo.events.map((event, i) => (
          <li key={i} className="relative">
            <span className={cn("absolute top-1 -left-[26px] size-3 rounded-full ring-4 ring-card", event.who === "agent" ? "bg-brand-500" : event.who === "you" ? "bg-[#211a35]" : "bg-border")} aria-hidden />
            <p className="text-xs text-muted-foreground">
              {event.time} · <span className="font-medium text-strong">{event.actor}</span>
              {event.level ? <span className="ml-2 rounded-full border border-brand-500/20 bg-brand-950 px-1.5 py-px text-[10px] font-medium text-brand-300">{event.level}</span> : null}
            </p>
            <p className="mt-0.5 text-sm text-strong">{event.text}</p>
          </li>
        ))}
      </ol>
    </ExampleFrame>
  );
}

export function BeforeAfterDemo({ id }: { id: string }) {
  const demo = BEFORE_AFTER[id];
  if (!demo) return null;
  const side = (part: typeof demo.before, accent: boolean) => (
    <div className={cn("rounded-xl border p-4", accent ? "border-brand-500/30 bg-brand-950/50" : "border-border bg-background")}>
      <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{part.label}</p>
      <p className="mt-1 font-semibold text-strong">{part.heading}</p>
      <ul className="mt-3 grid gap-1.5 text-sm text-strong">
        {part.rows.map((row) => (
          <li key={row} className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-brand-500" aria-hidden />
            {row}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <ExampleFrame title={demo.title} kind="Before and after">
      <div className="grid gap-3 md:grid-cols-2">
        {side(demo.before, false)}
        {side(demo.after, true)}
      </div>
    </ExampleFrame>
  );
}

export function DecisionDemo({ id }: { id: string }) {
  const guide = DECISIONS[id];
  const [path, setPath] = useState<string[]>(guide ? [guide.start] : []);
  const [answer, setAnswer] = useState<{ text: string; link?: { label: string; href: string } } | null>(null);
  if (!guide) return null;
  const node = guide.nodes[path[path.length - 1]];
  return (
    <ExampleFrame title={guide.title} kind="Decision guide">
      <div className="grid gap-3" aria-live="polite">
        {answer ? (
          <div className="rounded-xl border border-brand-500/25 bg-brand-950/60 p-4">
            <p className="text-sm text-strong">{answer.text}</p>
            {answer.link ? (
              <a href={answer.link.href} className={cn("mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-300 underline-offset-4 hover:underline", focusRing)}>
                {answer.link.label} <ArrowRight className="size-4" aria-hidden />
              </a>
            ) : null}
          </div>
        ) : (
          <>
            <p className="font-medium text-strong">{node.question}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {node.options.map((option) => (
                <button key={option.label} type="button" onClick={() => (option.answer ? setAnswer(option.answer) : option.next ? setPath([...path, option.next]) : null)} className={cn("rounded-xl border border-border bg-background px-3 py-2.5 text-left text-sm text-strong transition-colors hover:border-brand-500/50 hover:bg-brand-950/40", focusRing)}>
                  {option.label}
                </button>
              ))}
            </div>
          </>
        )}
        {path.length > 1 || answer ? (
          <button
            type="button"
            onClick={() => {
              setAnswer(null);
              setPath([guide.start]);
            }}
            className={cn("inline-flex items-center gap-1.5 justify-self-start text-xs text-muted-foreground hover:text-strong", focusRing)}
          >
            <RotateCcw className="size-3.5" aria-hidden /> Start again
          </button>
        ) : null}
      </div>
    </ExampleFrame>
  );
}

/**
 * A reviewed recording: the published tutorial's own video, captions on by default, transcript beside it. Nothing
 * plays until the person presses play; the browser's own controls are keyboard operable.
 */
export function VideoWalkthrough({ pageId, title, video, poster, captions, transcript, durationSeconds }: { pageId: string; title: string; video: string; poster: string; captions: string; transcript: string; durationSeconds: number }) {
  const started = useRef(false);
  const minutes = Math.max(1, Math.round(durationSeconds / 60));
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-2xl border border-border bg-card">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-brand-950/60 px-4 py-2.5">
        <span className="text-sm font-semibold text-strong">{title}</span>
        <span className="text-[11px] font-medium text-brand-300">Recorded walkthrough · about {minutes} min · captions</span>
      </figcaption>
      <video
        controls
        preload="none"
        playsInline
        poster={poster}
        className="aspect-video w-full bg-black"
        onPlay={() => {
          if (started.current) return;
          started.current = true;
          void recordDocSignal("walkthrough_started", pageId);
        }}
        onEnded={() => void recordDocSignal("walkthrough_completed", pageId)}
      >
        <source src={video} type="video/mp4" />
        <track kind="captions" src={captions} srcLang="en" label="English" default />
      </video>
      <details className="group border-t border-border px-4 py-3">
        <summary className={cn("cursor-pointer text-sm font-medium text-strong", focusRing)}>Read the transcript</summary>
        <div className="mt-2 grid gap-2 text-sm leading-relaxed text-muted-foreground">
          {transcript.split(/\n\n+/).map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>
      </details>
    </figure>
  );
}
