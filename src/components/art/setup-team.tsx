"use client";

/** The two pictures around the build: the team setting up, and the team that is there. Both are drawn from what the
 * server says about each agent (setupStatus.overview), so a mark fills only as real work finishes. */
import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { Check } from "@/components/icons";
import { cn } from "@/lib/utils";

import { Art, ContourMark, Thread, THREAD, THREAD_ORDER } from "./threads";

export type SetupAgent = { id: string; agent: AgentId; name: string; words: string; state: "done" | "running" | "needs_you" };

function Portrait({ row, className }: { row: SetupAgent; className?: string }) {
  return (
    <span className={cn("relative inline-flex rounded-full bg-card", className)} style={{ boxShadow: `0 0 0 3px ${THREAD[row.agent]}` }}>
      <AgentAvatar agent={row.agent} size="md" />
      {row.state === "done" ? (
        <span className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full bg-success text-white dark:text-background ring-2 ring-card" aria-hidden>
          <Check className="size-3" />
        </span>
      ) : null}
    </span>
  );
}

export function SettingUp({ agents }: { agents: SetupAgent[] }) {
  const done = agents.filter((row) => row.state !== "running").length;
  const filled = agents.length ? Math.max(0.06, done / agents.length) : 0;
  const sides = [agents.filter((_, i) => i % 2 === 0), agents.filter((_, i) => i % 2 === 1)];
  const at = (side: number, i: number) => ({ x: side === 0 ? 130 : 870, y: ((i + 0.5) / sides[side].length) * 330 + 20 });
  return (
    <div>
      {/* Wide: every agent's line runs into the company. */}
      <div className="relative mx-auto hidden aspect-[1000/470] w-full max-w-[920px] md:block">
        <Art viewBox="0 0 1000 470" className="absolute inset-0 size-full">
          {sides.map((rows, side) =>
            rows.map((row, i) => {
              const { x, y } = at(side, i);
              const lane = (side === 0 ? -1 : 1) * (6 + i * 9);
              const inward = side === 0 ? 1 : -1;
              const d = `M${x} ${y}C${x + inward * 150} ${y} ${500 + lane * 2 - inward * 170} ${436 + i * 7} ${500 + lane - inward * 24} ${436 + i * 7}Q${500 + lane * 0.4} ${436 + i * 7} ${500 + lane * 0.3} 396`;
              return (
                <g key={row.id}>
                  <Thread d={d} colour={THREAD[row.agent]} width={5} draw />
                  {row.state === "running" ? <path className="thread-run" d={d} fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 27" /> : null}
                </g>
              );
            }),
          )}
          <ContourMark x={500} y={185} scale={3.4} filled={filled} />
        </Art>
        {sides.map((rows, side) =>
          rows.map((row, i) => {
            const { x, y } = at(side, i);
            return (
              <div key={row.id} className="absolute grid w-44 -translate-x-1/2 justify-items-center gap-2 text-center" style={{ left: `${x / 10}%`, top: `calc(${(y / 470) * 100}% - 1.25rem)` }}>
                <Portrait row={row} />
                <span className={cn("rounded bg-[var(--background)]/80 px-1 text-sm leading-snug font-medium", row.state === "running" ? "text-strong" : "text-muted-foreground")}>{row.words}</span>
              </div>
            );
          }),
        )}
      </div>
      {/* A phone: the company fills up over the list. */}
      <div className="grid gap-6 md:hidden">
        <Art viewBox="0 0 320 250" className="mx-auto w-full max-w-[17rem]">
          <ContourMark x={160} y={104} scale={2.3} filled={filled} />
        </Art>
        <ul className="grid gap-4">
          {agents.map((row) => (
            <li key={row.id} className="flex items-center gap-4">
              <Portrait row={row} />
              <span className={cn("text-[15px] leading-snug font-medium", row.state === "running" ? "text-strong" : "text-muted-foreground")}>{row.words}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Eight lines opening from the company like a hand; the agents who are on the team stand at the end of theirs. */
export function TeamBloom({ agents, className }: { agents: readonly AgentId[]; className?: string }) {
  const end = (i: number) => {
    const angle = ((-90 + (i - 3.5) * 21) * Math.PI) / 180;
    return { x: 500 + Math.cos(angle) * 440, y: 320 + Math.sin(angle) * 270 };
  };
  // The unchosen lines keep their place, faint: the team can grow into them.
  const order = [...THREAD_ORDER].sort((a, b) => Number(agents.includes(a)) - Number(agents.includes(b)));
  return (
    <div className={cn("relative mx-auto aspect-[1000/470] w-full max-w-[760px]", className)}>
      <Art viewBox="0 0 1000 470" className="absolute inset-0 size-full">
        {order.map((agent) => {
          const i = THREAD_ORDER.indexOf(agent);
          const { x, y } = end(i);
          const e = i - 3.5;
          const on = agents.includes(agent);
          return <Thread key={agent} draw={on} casing={false} faint={!on} colour={THREAD[agent]} width={6} d={`M${500 + e * 1.5} 400C${500 + e * 12} 462 ${x} ${Math.max(y + 170, 380)} ${x} ${y}`} />;
        })}
        <ContourMark x={500} y={225} scale={3} />
      </Art>
      {agents.map((agent) => {
        const { x, y } = end(THREAD_ORDER.indexOf(agent));
        return (
          <span key={agent} aria-hidden className="absolute inline-flex -translate-x-1/2 -translate-y-1/2 rounded-full bg-card" style={{ left: `${x / 10}%`, top: `${(y / 470) * 100}%`, boxShadow: `0 0 0 3px ${THREAD[agent]}` }}>
            <AgentAvatar agent={agent} size="md" />
          </span>
        );
      })}
    </div>
  );
}
