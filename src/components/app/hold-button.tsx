"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { Hand, Loader2 } from "@/components/icons";
import { cn } from "@/lib/utils";

const HOLD_MS = 900;
const LEARNED = "selestial-hold-learned";

function subscribeLearned() {
  return () => undefined;
}
function holdLearned() {
  try {
    return sessionStorage.getItem(LEARNED) === "1";
  } catch {
    return false;
  }
}

/**
 * A decision moves only when a person holds the button. A stray click or tap approves nothing.
 * Works with a pointer, and with Space or Enter held down. `quiet` is the same press without the fill, for every one on a
 * screen but the one that is next: a screen has one filled button.
 */
export function HoldButton({ label, holdingLabel, onConfirm, disabled, busy, quiet, className, onProgress }: { label: string; holdingLabel: string; onConfirm: () => void; disabled?: boolean; busy?: boolean; quiet?: boolean; className?: string; /** How far the hold is, 0 to 1, for a drawing that closes with it. */ onProgress?: (value: number) => void }) {
  const [progress, setShown] = useState(0);
  const [heldNow, setHeldNow] = useState(false);
  const learned = useSyncExternalStore(subscribeLearned, holdLearned, () => false);
  const hint = !learned && !heldNow && !quiet;
  const hintId = useId();
  const told = useRef(onProgress);
  useEffect(() => {
    told.current = onProgress;
  }, [onProgress]);
  const setProgress = useCallback((value: number) => {
    setShown(value);
    told.current?.(value);
  }, []);
  const frame = useRef<number | null>(null);
  const started = useRef<number | null>(null);
  const confirm = useRef(onConfirm);
  useEffect(() => {
    confirm.current = onConfirm;
  }, [onConfirm]);

  const stop = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = null;
    started.current = null;
    setProgress(0);
  }, [setProgress]);

  const start = useCallback(() => {
    if (disabled || busy || started.current !== null) return;
    started.current = performance.now();
    const tick = (now: number) => {
      const value = Math.min(1, (now - (started.current ?? now)) / HOLD_MS);
      setProgress(value);
      if (value >= 1) {
        frame.current = null;
        started.current = null;
        setProgress(0);
        try {
          sessionStorage.setItem(LEARNED, "1");
        } catch {
          // The hint still hides for the rest of this page.
        }
        setHeldNow(true);
        confirm.current();
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [busy, disabled, setProgress]);

  useEffect(() => () => stop(), [stop]);

  // The button takes the height asked for; around it there is room for the words under it.
  return (
    <div className={cn("grid gap-1", className, "h-auto max-sm:h-auto")}>
      <button
        type="button"
        disabled={disabled || busy}
        title="Press and hold"
        aria-describedby={hint ? hintId : undefined}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onKeyDown={(event) => {
          if ((event.key === " " || event.key === "Enter") && !event.repeat) {
            event.preventDefault();
            start();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === " " || event.key === "Enter") stop();
        }}
        onBlur={stop}
        onContextMenu={(event) => event.preventDefault()}
        className={cn(
          "relative inline-flex h-9 w-full touch-none items-center justify-center gap-2 overflow-hidden rounded-lg border px-4 text-sm font-medium transition-shadow duration-(--duration-fast) select-none max-sm:h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60",
          quiet ? "ui-btn-outline border-control bg-card text-strong shadow-[var(--outline-shadow,0_0_#0000)] hover:bg-state-hover" : "ui-btn-primary border-transparent bg-[#6838ef] text-white shadow-[var(--primary-shadow,0_0_#0000)]",
          className,
        )}
      >
        <span aria-hidden className={cn("absolute inset-y-0 left-0", quiet ? "bg-brand-500/25" : "bg-white/25")} style={{ width: `${progress * 100}%` }} />
        <span className="relative inline-flex items-center gap-2">
          {busy || progress > 0 ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Hand className="size-4" aria-hidden />}
          {progress > 0 ? holdingLabel : label}
        </span>
      </button>
      {hint ? (
        <p id={hintId} className="text-center text-xs text-muted-foreground">
          Press and hold
        </p>
      ) : null}
    </div>
  );
}
