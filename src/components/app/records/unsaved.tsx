"use client";

/**
 * Words half written in an open record are asked about before that record goes, whichever way it would: another row, its close
 * button or Escape. Nothing has to report itself. A text field that is still on the page and no longer says what it said when
 * the person came to it is unsaved; a form that sent what it had is gone, and so is its field.
 */
import { useCallback, useEffect, useId, useRef, useState, type FocusEvent, type MouseEvent } from "react";

import { Button } from "@/components/ui/button";

export type Asking = { keep: () => void; discard: () => void };
export type Unsaved = { note: (event: FocusEvent<HTMLElement>) => void; guard: (then: () => void) => void; asking: Asking | null; /** Holds a press on another row until the person has answered, for a page that opens rows itself. */ holdList?: (event: MouseEvent<HTMLElement>) => void };

type Field = HTMLInputElement | HTMLTextAreaElement;
const written = (target: EventTarget): target is Field => target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ["text", "email", "tel", "url", "number", "date", "time"].includes(target.type));

export function useUnsaved({ list }: { /** Hold presses in the list too, for a page that doesn't guard its own. */ list?: boolean } = {}): Unsaved {
  const fields = useRef(new Map<Field, string>());
  const [then, setThen] = useState<{ go: () => void } | null>(null);
  const changed = () => [...fields.current].filter(([field, was]) => field.isConnected && field.value.trim() !== was.trim()).map(([field]) => field);
  const note = useCallback((event: FocusEvent<HTMLElement>) => {
    // What a dialog over the page holds is that dialog's to ask about.
    if (written(event.target) && event.currentTarget.contains(event.target) && !fields.current.has(event.target)) fields.current.set(event.target, event.target.value);
  }, []);
  const guard = (go: () => void) => {
    if (changed().length) return setThen({ go });
    fields.current.clear();
    setThen(null);
    go();
  };
  const replaying = useRef(false);
  const holdList = (event: MouseEvent<HTMLElement>) => {
    const press = (event.target as HTMLElement).closest<HTMLElement>("button, a[href]");
    if (!press || replaying.current || !changed().length) return;
    event.preventDefault();
    event.stopPropagation();
    guard(() => {
      replaying.current = true;
      press.click();
      replaying.current = false;
    });
  };
  return {
    note,
    guard,
    ...(list ? { holdList } : {}),
    asking: then && {
      keep: () => {
        const [field] = changed();
        setThen(null);
        requestAnimationFrame(() => field?.focus({ preventScroll: true }));
      },
      discard: () => {
        fields.current.clear();
        setThen(null);
        then.go();
      },
    },
  };
}

/** Asked where the person is about to lose something, in the record itself, so there is never a dialog over a dialog. */
export function Discard({ asking, className }: { asking: Asking; className?: string }) {
  const keep = useRef<HTMLButtonElement>(null);
  const words = useId();
  // Once, as it appears. An update meanwhile never takes the keyboard back from the other button.
  useEffect(() => keep.current?.focus({ preventScroll: true }), []);
  return (
    <div
      role="group"
      aria-labelledby={words}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        asking.keep();
      }}
      className={`mt-2 grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3 ${className ?? ""}`}
    >
      <p id={words} className="text-sm text-strong">
        What you typed here isn’t saved.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button ref={keep} variant="primary" size="sm" onClick={asking.keep}>
          Keep editing
        </Button>
        <Button variant="outline" size="sm" onClick={asking.discard}>
          Discard it
        </Button>
      </div>
    </div>
  );
}
