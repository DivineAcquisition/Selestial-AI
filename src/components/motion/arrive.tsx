"use client";

/**
 * Things that come into a conversation while someone is looking at it. What was there when it opened is simply there;
 * a message, a step or a card that comes after that steps in once (`.chat-enter`, src/app/chat.css), and new words are
 * written out instead of landing in clumps. Calm keeps a short fade and no writing; reduced motion shows the change alone.
 */
import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { nextLength } from "@/lib/app/chat/typing";
import { cn } from "@/lib/utils";

import { DURATION } from "./live";
import { useCalm } from "./preferences";

const Opened = createContext<() => boolean>(() => false);

/** One conversation, once its messages are on the page. `fresh`: it was only just started, so its first messages are news too. */
export function Arrivals({ fresh = false, children }: { fresh?: boolean; children: ReactNode }) {
  const opened = useRef(fresh);
  const read = useCallback(() => opened.current, []);
  useEffect(() => {
    opened.current = true;
  }, []);
  return <Opened.Provider value={read}>{children}</Opened.Provider>;
}

/** Whether this came after the conversation was first drawn. Decided once, when it appears, and kept. */
export function useArrived(): boolean {
  const opened = useContext(Opened);
  const [arrived] = useState(() => opened());
  return arrived;
}

/** An element that steps in when it arrives. */
export function Arrive({ as: Tag = "div", className, ...rest }: { as?: "div" | "li" | "span" } & ComponentProps<"div"> & ComponentProps<"li">) {
  const arrived = useArrived();
  return <Tag className={cn(className, arrived && "chat-enter") || undefined} {...rest} />;
}

/** Folds open and shut in place, so what is under it slides instead of jumping. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const calm = useCalm();
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: calm ? 0 : DURATION.enter, ease: [0.2, 0, 0, 1] }}>
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** The longest step between two frames that counts: after a pause, writing goes on from where it was. */
const LONGEST_FRAME = 50;

/**
 * Words as they are written. `target` is what the record says now; what comes back runs after it, frame by frame, and ends
 * on it exactly. Words that were there when the page opened are shown at once, and so is anything that replaces rather than
 * adds to what is shown.
 */
export function useWritten(target: string, writing: boolean): { text: string; behind: boolean } {
  const calm = useCalm();
  const arrived = useArrived();
  const [shown, setShown] = useState(() => (arrived ? "" : target));
  const last = useRef(0);
  const follows = !calm && target.startsWith(shown);
  const text = follows ? shown : target;
  useEffect(() => {
    if (shown === target) return;
    // A page nobody can see draws no frames: it is caught up on the first one it gets.
    const frame = requestAnimationFrame((now) => {
      const since = Math.min(LONGEST_FRAME, Math.max(1, now - last.current));
      last.current = now;
      setShown(follows ? target.slice(0, nextLength(target, shown.length, since, writing)) : target);
    });
    return () => cancelAnimationFrame(frame);
  }, [follows, shown, target, writing]);
  return { text, behind: text !== target };
}
