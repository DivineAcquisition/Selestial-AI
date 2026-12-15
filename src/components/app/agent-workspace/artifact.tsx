"use client";

/**
 * The work preview beside an agent conversation: one frame for every kind of output an agent prepares, so each
 * reads the same way (what it is, where it stands, where its record lives) and can be widened, resized or closed.
 * An artifact is always an authorized record or the run's own structured display: the registry below names the
 * kinds that exist. Nothing in it renders markup or code an agent wrote.
 */
import Link from "next/link";
import { useCallback, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { ArrowUpRight, Maximize, Minimize, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { Phase } from "./execution";
import { PhaseChip } from "./execution-view";

/**
 * The kinds of output the preview shows. Add a kind here with its title, then give the workspace the component
 * that draws it from its record; the frame, phase and layout come with it.
 */
export const ARTIFACTS = {
  /** Recruiter's private application draft, bound to the thread (api.agentChat.thread recruiting). */
  application: { title: "Hiring application", record: "Open in Application forms" },
  /** Sales's estimate: the opportunity's booking draft, priced live, against the quote (api.agentChat.thread selling). */
  estimate: { title: "Estimate", record: "Open full booking" },
  /** What the run's tools showed: records, figures, a chart, pictures (convex/agents/runtime/tool.ts Display). */
  results: { title: "Results", record: null },
  /** The agent's own records that need the owner, from its domain briefing. */
  records: { title: "Records", record: "Open work list" },
  /** The run's progress while it prepares work that has no visual output yet. */
  execution: { title: "Progress", record: null },
} as const satisfies Record<string, { title: string; record: string | null }>;

export type ArtifactKind = keyof typeof ARTIFACTS;

/** Phases that show their chip in the frame's header. A finished output carries its own state. */
const SHOWN: ReadonlySet<Phase> = new Set(["generating", "updating", "awaiting_approval", "completed", "failed", "stopped"]);

/** The preview's header: the output's name, its phase, its record and the layout controls, then the progress strip. */
export function ArtifactFrame({
  kind,
  phase,
  href,
  wide,
  onWide,
  onClose,
  strip,
}: {
  kind: ArtifactKind;
  phase: Phase | null;
  href?: string | null;
  wide: boolean;
  onWide: () => void;
  onClose: () => void;
  strip?: ReactNode;
}) {
  const { title, record } = ARTIFACTS[kind];
  return (
    <>
      <div className="flex min-h-12 items-center gap-2 border-b border-border px-4 py-2" data-artifact={kind}>
        <h2 className="min-w-0 truncate text-sm font-semibold text-strong">{title}</h2>
        {phase && SHOWN.has(phase) ? <PhaseChip phase={phase} /> : null}
        <span className="flex-1" />
        {href && record ? (
          <Button size="sm" variant="ghost" className="hidden sm:inline-flex" render={<Link href={href} />}>
            {record}
            <ArrowUpRight aria-hidden />
          </Button>
        ) : null}
        <Button size="icon-sm" variant="ghost" className="hidden @min-[860px]/desk:flex" aria-label={wide ? "Restore split" : "Expand preview"} title={wide ? "Restore split" : "Expand preview"} onClick={onWide}>
          {wide ? <Minimize /> : <Maximize />}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close preview" title="Close preview" onClick={onClose}>
          <X />
        </Button>
      </div>
      {strip}
    </>
  );
}

// ── Split ────────────────────────────────────────────────────────────────────────────────────────────

const KEY = "selestial.workspace.split.v1";
export const SPLIT = { min: 40, max: 70, initial: 58, step: 2 } as const;

/** A stored width, kept within bounds; anything unreadable is the default. */
export function parseSplit(value: string | null): number {
  const n = Number(value);
  if (!value || !Number.isFinite(n)) return SPLIT.initial;
  return Math.min(SPLIT.max, Math.max(SPLIT.min, Math.round(n)));
}

const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}
function read() {
  try {
    return parseSplit(window.localStorage.getItem(KEY));
  } catch {
    return SPLIT.initial;
  }
}

/** The preview's share of the desk, in percent, remembered on this device. */
export function useSplit(): [number, (next: number) => void] {
  const value = useSyncExternalStore(subscribe, read, () => SPLIT.initial);
  const set = useCallback((next: number) => {
    try {
      window.localStorage.setItem(KEY, String(parseSplit(String(next))));
    } catch {
      // Private browsing: the width holds for this page only.
    }
    listeners.forEach((notify) => notify());
  }, []);
  return [value, set];
}

/**
 * The handle between the conversation and the preview. Drag it, or focus it and use the arrow keys, Home and
 * End. Double-click puts it back. It is a separator with its value, so a screen reader hears the width.
 */
export function SplitHandle({ value, onChange, container }: { value: number; onChange: (next: number) => void; container: React.RefObject<HTMLElement | null> }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number; value: number } | null>(null);
  const clamp = (n: number) => Math.min(SPLIT.max, Math.max(SPLIT.min, n));
  const down = (event: PointerEvent<HTMLDivElement>) => {
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = { x: event.clientX, width: box.width, value };
    setDragging(true);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const { x, width, value: from } = start.current;
    onChange(clamp(Math.round(from - ((event.clientX - x) / width) * 100)));
  };
  const up = () => {
    start.current = null;
    setDragging(false);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "ArrowLeft" ? value + SPLIT.step : event.key === "ArrowRight" ? value - SPLIT.step : event.key === "Home" ? SPLIT.max : event.key === "End" ? SPLIT.min : null;
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next));
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize preview"
      aria-valuemin={SPLIT.min}
      aria-valuemax={SPLIT.max}
      aria-valuenow={value}
      aria-valuetext={`Preview ${value}% wide`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      onDoubleClick={() => onChange(SPLIT.initial)}
      className="group relative -mx-2 hidden w-4 shrink-0 cursor-col-resize touch-none items-center justify-center outline-none @min-[860px]/desk:flex"
    >
      <span
        aria-hidden
        className={cn(
          "h-10 w-1 rounded-full bg-border transition-colors duration-150 group-hover:bg-brand-500/50 group-focus-visible:bg-brand-500",
          dragging && "bg-brand-500",
        )}
      />
    </div>
  );
}
