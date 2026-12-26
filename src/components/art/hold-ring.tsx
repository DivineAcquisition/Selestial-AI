/** An agent's portrait inside a ring that closes in the agent's colour: how far a held press is, or that it is done. */
import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { cn } from "@/lib/utils";

import { THREAD } from "./threads";

export function HoldRing({ agent, progress, className }: { agent: AgentId; progress: number; className?: string }) {
  const length = 2 * Math.PI * 46;
  return (
    <span className={cn("relative inline-grid size-28 place-items-center", className)} aria-hidden>
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90">
        <circle cx="50" cy="50" r="46" fill="none" stroke={THREAD[agent]} strokeWidth="5" opacity=".2" />
        {progress > 0 ? <circle cx="50" cy="50" r="46" fill="none" stroke={THREAD[agent]} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${length * progress} ${length}`} /> : null}
      </svg>
      <AgentAvatar agent={agent} size="lg" className="size-[78%] [&_img]:size-full" />
    </span>
  );
}
