"use client";

/**
 * Motion that follows the record. Every animation here starts from a change this page observed in a live
 * query: a row that arrived after the page first drew, a status that moved while someone was looking, a row
 * that left because its work was done. Nothing animates on first draw, on a timer, or for work the record
 * does not show. Calm keeps the change visible with shorter, quieter movement; reduced motion (the device's
 * or the person's choice) shows the change without movement, through MotionConfig in ./preferences.
 */
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useCalm } from "./preferences";

/** Short, then shorter when calm. Seconds, as Motion takes them. */
export const DURATION = { state: 0.16, enter: 0.22, leave: 0.18 } as const;
const EASE = [0.2, 0, 0, 1] as const;

/**
 * The ids in `current` that were not in `previous`. The first observation (`previous` null) has no arrivals:
 * what a page shows when it opens is not news.
 */
export function arrivals(previous: ReadonlySet<string> | null, current: readonly string[]): Set<string> {
  if (!previous) return new Set();
  return new Set(current.filter((id) => !previous.has(id)));
}

/**
 * Ids that arrived since the page first drew, kept for as long as they are shown, so a row keeps its "new"
 * entrance through re-renders and only that one entrance plays. A hidden tab marks nothing: the person did
 * not see it arrive, so on return the list is simply current.
 */
export function useArrivals(ids: readonly string[]): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const [arrived, setArrived] = useState<ReadonlySet<string>>(() => new Set());
  const key = ids.join("\u0000");
  useEffect(() => {
    const previous = seen.current;
    seen.current = new Set(ids);
    const fresh = typeof document !== "undefined" && document.hidden ? new Set<string>() : arrivals(previous, ids);
    setArrived((last) => {
      const kept = new Set([...last].filter((id) => seen.current!.has(id)));
      for (const id of fresh) kept.add(id);
      return kept.size === last.size && [...kept].every((id) => last.has(id)) ? last : kept;
    });
    // `key` stands for `ids`: the same ids in the same order are the same observation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return arrived;
}

/** A move from one state to another that this page watched happen. */
export type Transition<T> = { from: T; to: T; at: number };

/**
 * The transition between two observations, or null. The first observation, an unknown value (still loading)
 * and an unchanged value are not transitions.
 */
export function transitionOf<T>(previous: T | undefined, current: T | undefined, at: number): Transition<T> | null {
  if (previous === undefined || current === undefined || previous === current) return null;
  return { from: previous, to: current, at };
}

/**
 * The last transition of a live value that this page observed, for completion feedback: a run that finished
 * while its page was open, a request that was answered. It is cleared when the value moves again.
 */
export function useTransition<T>(value: T | undefined): Transition<T> | null {
  const last = useRef<T | undefined>(undefined);
  const [seen, setSeen] = useState<Transition<T> | null>(null);
  useEffect(() => {
    const change = transitionOf(last.current, value, Date.now());
    if (value !== undefined) last.current = value;
    if (change) setSeen(change);
  }, [value]);
  return seen;
}

/**
 * A status that changes in place. When its `value` changes the old words step out and the new ones step in;
 * on first draw it simply shows. `value` is what the status means (a run's state), not its label.
 */
export function LiveStatus({ value, children, className }: { value: string; children: ReactNode; className?: string }) {
  const calm = useCalm();
  return (
    <span className={className ?? "inline-grid"}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={value}
          className="col-start-1 row-start-1 inline-flex"
          initial={calm ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={calm ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.96 }}
          transition={{ duration: DURATION.state, ease: EASE }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Rows that enter and leave inside a parent that is not a LiveList (a grid of cards). */
export { AnimatePresence as LiveGroup } from "motion/react";

/**
 * A list whose rows enter when they arrive and fold away when they leave. Rows present on first draw do not
 * animate. Give each row `<Row id>`; the list decides which of them arrived.
 */
export function LiveList({ as = "ol", ids, className, children, label }: { as?: "ol" | "ul"; ids: readonly string[]; className?: string; children: (arrived: ReadonlySet<string>) => ReactNode; label?: string }) {
  const arrived = useArrivals(ids);
  const List = as === "ol" ? motion.ol : motion.ul;
  return (
    <List className={className} aria-label={label}>
      <AnimatePresence initial={false}>{children(arrived)}</AnimatePresence>
    </List>
  );
}

/**
 * One row of a LiveList. `arrived` comes from the list. Its exit plays when the record leaves the query; the
 * rows below then slide up into its place (layout), so nothing jumps.
 */
export function LiveRow({ arrived, children, className, as = "li", ...rest }: { arrived: boolean; children: ReactNode; className?: string; as?: "li" | "div" } & Record<`data-${string}`, string>) {
  const calm = useCalm();
  const Row = as === "li" ? motion.li : motion.div;
  return (
    <Row
      layout={calm ? false : "position"}
      className={className}
      data-arrived={arrived ? "" : undefined}
      initial={arrived ? (calm ? { opacity: 0 } : { opacity: 0, y: -6 }) : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={calm ? { opacity: 0, transition: { duration: DURATION.leave } } : { opacity: 0, scale: 0.98, transition: { duration: DURATION.leave, ease: EASE } }}
      transition={{ duration: DURATION.enter, ease: EASE }}
      {...rest}
    >
      {children}
    </Row>
  );
}
