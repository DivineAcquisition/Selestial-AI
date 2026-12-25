"use client";

/**
 * Under a new message, the team: as it is typed, a line runs from the box to each agent it sounds like (lib/app/chat/who.ts).
 * A picture of who does what; Chat decides what really happens with the message.
 */
import { AGENT_NAME, AgentAvatar } from "@/components/app/agent";
import { agentNames, THREAD, THREAD_ORDER } from "@/components/art/threads";
import { soundsLike } from "@/lib/app/chat/who";
import { cn } from "@/lib/utils";

export function Listening({ text }: { text: string }) {
  const lit = soundsLike(text);
  const x = (i: number) => ((i + 0.5) / THREAD_ORDER.length) * 1000;
  return (
    <div className="w-full">
      <svg viewBox="0 0 1000 90" preserveAspectRatio="none" aria-hidden focusable="false" className="h-14 w-full sm:h-16">
        {THREAD_ORDER.map((agent, i) => {
          const on = lit.indexOf(agent);
          if (on < 0) return <path key={agent} d={`M${x(i)} 52V90`} stroke={THREAD[agent]} opacity=".5" strokeWidth="3" strokeDasharray="0.5 8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
          const from = 500 + (on - (lit.length - 1) / 2) * 90;
          return <path key={`${agent}-on`} className="thread-fade" d={`M${from} 0C${from} 60 ${x(i)} 24 ${x(i)} 90`} fill="none" stroke={THREAD[agent]} strokeWidth="4" vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      <ul className="grid grid-cols-8" aria-hidden>
        {THREAD_ORDER.map((agent) => {
          const on = lit.includes(agent);
          return (
            <li key={agent} className="grid justify-items-center gap-1.5">
              <span className={cn("inline-flex rounded-full bg-card transition-opacity duration-200 motion-reduce:transition-none", lit.length && !on && "opacity-35")} style={{ boxShadow: `0 0 0 ${on ? 3 : 2}px ${THREAD[agent]}` }}>
                <AgentAvatar agent={agent} size="sm" />
              </span>
              <span className={cn("text-xs font-medium max-sm:text-[0.65rem]", on ? "text-strong" : "text-muted-foreground max-sm:invisible")}>{AGENT_NAME[agent]}</span>
            </li>
          );
        })}
      </ul>
      <p role="status" className="mt-3 min-h-5 text-center text-sm text-muted-foreground">
        {lit.length ? `Sounds like ${agentNames(lit)}.` : ""}
      </p>
    </div>
  );
}
