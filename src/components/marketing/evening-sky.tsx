"use client";

/**
 * The hero's sky. The sparkles and the far town shift a few pixels against the pointer, which gives the scene depth.
 * Nothing shifts for touch, or for anyone who asks for reduced motion, and the page reads the same without it.
 */
import { useEffect, useRef, type ReactNode } from "react";

export function EveningSky({ children, className, labelledBy }: { children: ReactNode; className?: string; labelledBy: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !window.matchMedia("(prefers-reduced-motion: no-preference) and (pointer: fine)").matches) return;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        node.style.setProperty("--look-x", (event.clientX / window.innerWidth - 0.5).toFixed(3));
        node.style.setProperty("--look-y", (event.clientY / window.innerHeight - 0.5).toFixed(3));
      });
    };
    node.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener("pointermove", onMove);
    };
  }, []);
  return (
    <section ref={ref} aria-labelledby={labelledBy} className={className}>
      {children}
    </section>
  );
}
