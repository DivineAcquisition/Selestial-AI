"use client";

/**
 * "What should your team help with?": the outcomes as one column, and from each chosen one its agent's line running into the
 * company's mark. An agent not chosen has a short dotted end, so the picture says "could join", not "missing". The rows
 * are measured, because a description wraps to a different height on every screen. Below a wide page there is no room
 * beside the rows and the list stands on its own; the count is said in words either way.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { AgentId } from "@/components/app/agent";

import { across, ContourMark, Thread, THREAD } from "./threads";

type Measured = { width: number; height: number; rows: { x: number; y: number }[] };
const ART = 340;

export function TeamThreads({ agents, company, children }: { /** In the order the rows are drawn. */ agents: { agent: AgentId; on: boolean }[]; company?: string; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<Measured | null>(null);
  const count = agents.length;
  useLayoutEffect(() => {
    const box = frame.current;
    const holder = list.current;
    if (!box || !holder) return;
    const measure = () => {
      const outer = box.getBoundingClientRect();
      const rows = [...holder.querySelectorAll<HTMLElement>("[role=checkbox]")].map((node) => {
        const row = (node.parentElement ?? node).getBoundingClientRect();
        return { x: row.right - outer.left, y: row.top - outer.top + row.height / 2 };
      });
      setAt({ width: outer.width, height: outer.height, rows });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [count]);

  const on = agents.filter((row) => row.on).length;
  const words = `${on} ${on === 1 ? "agent" : "agents"} on your team`;
  const cx = at ? at.width - ART / 2 : 0;
  const cy = at ? Math.max(150, at.height / 2 - 125) : 0;
  const foot = cy + 60 * 2.7;
  let joined = 0;
  return (
    <div ref={frame} className="relative lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
      <div ref={list} className="min-w-0">
        {children}
      </div>
      {at && at.rows.length === count ? (
        <svg width={at.width} height={at.height} aria-hidden focusable="false" className="pointer-events-none absolute inset-0 hidden overflow-visible [--thread-under:var(--card)] lg:block">
          {agents.map(({ agent, on: chosen }, i) => {
            const { x, y } = at.rows[i];
            if (!chosen) return <path key={agent} d={across(x + 4, y, x + 34, y + 2)} fill="none" stroke={THREAD[agent]} strokeWidth="3" strokeDasharray="1 8" strokeLinecap="round" opacity=".75" />;
            // Each line turns in a lane of its own, comes in under the mark and rises into its point.
            const lane = joined++ - (on - 1) / 2;
            const low = foot + 44 + lane * 9;
            const end = cx + lane * 2.2;
            return <Thread key={`${agent}-on`} draw colour={THREAD[agent]} width={5} d={`M${x} ${y}C${x + 74 - lane * 5} ${y} ${x + 24 - lane * 7} ${low} ${x + 118} ${low}H${end - 30}Q${end} ${low} ${end} ${foot - 6}`} />;
          })}
          <ContourMark x={cx} y={cy} scale={2.7} />
        </svg>
      ) : null}
      <div className="mt-4 lg:relative lg:mt-0">
        <p role="status" className="text-center text-sm font-semibold text-strong lg:absolute lg:inset-x-0" style={at ? { top: foot + 92 } : undefined}>
          {words}
          {company ? <span className="mt-0.5 block font-normal text-muted-foreground">{company}</span> : null}
        </p>
      </div>
    </div>
  );
}
