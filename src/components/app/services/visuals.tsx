"use client";

import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { useCalm } from "@/components/motion/preferences";
import { useEffect, useState } from "react";

import { ArrowDownRight, ArrowUpRight } from "@/components/icons";
import { cn } from "@/lib/utils";

import { formatCents } from "../../../../convex/lib/services/words";

/**
 * A price that rolls to its new value when an edit moves it, so cause and effect are seen rather than
 * read. Screen readers get the final amount only, never the frames in between; with reduced motion
 * it simply changes.
 */
export function AnimatedMoney({ cents, className }: { cents: number; className?: string }) {
  const reduce = useCalm();
  const value = useMotionValue(cents);
  const text = useTransform(value, (v) => formatCents(Math.round(v)));
  useEffect(() => {
    if (reduce) {
      value.jump(cents);
      return;
    }
    const controls = animate(value, cents, { duration: 0.5, ease: [0.22, 1, 0.36, 1] });
    return () => controls.stop();
  }, [cents, reduce, value]);
  return (
    <span className={className}>
      <span className="sr-only">{formatCents(cents)}</span>
      <motion.span aria-hidden>{text}</motion.span>
    </span>
  );
}

/**
 * How much the last edit moved the price: "+$12.00" with an arrow, fading after a moment. It is a
 * visual cue; the amount itself is announced by the price.
 */
export function PriceChange({ cents }: { cents: number | null }) {
  const reduce = useCalm();
  const [seen, setSeen] = useState({ cents, delta: 0, n: 0 });
  if (seen.cents !== cents) setSeen({ cents, delta: cents !== null && seen.cents !== null ? cents - seen.cents : 0, n: seen.n + 1 });
  if (!seen.delta) return null;
  const up = seen.delta > 0;
  return (
    <motion.span
      key={seen.n}
      aria-hidden
      initial={{ opacity: 0, y: reduce ? 0 : 4 }}
      animate={reduce ? { opacity: 1 } : { opacity: [0, 1, 1, 0], y: [4, 0, 0, -2] }}
      transition={reduce ? { duration: 0 } : { duration: 2.6, times: [0, 0.08, 0.8, 1] }}
      className={cn("inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums", up ? "bg-brand-500/10 text-brand-300" : "bg-success/10 text-success-foreground")}
    >
      {up ? <ArrowUpRight aria-hidden className="size-3.5" /> : <ArrowDownRight aria-hidden className="size-3.5" />}
      {up ? "+" : ""}
      {formatCents(seen.delta)}
    </motion.span>
  );
}
