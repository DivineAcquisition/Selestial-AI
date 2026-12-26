/**
 * An agent standing in a panel of their own colours, saying the one thing a page is about (docs/design-system/07-agent-
 * panels.md). The words are the page's own, worked out from its records by the screen that draws it; the portrait is
 * decoration. The colours are the portrait's and stay light in both themes, so the ink on them is fixed too.
 */
import Image from "next/image";

import type { AgentId } from "@/components/app/agent";
import { cn } from "@/lib/utils";

/** From the portrait's backdrop: its two colours, then ink that reads on both (at least 7:1). `ratio` is the cut-out's own. */
const LOOK: Record<AgentId, { from: string; to: string; ink: string; soft: string; ratio: number }> = {
  dispatch: { from: "#ffd86b", to: "#ffb066", ink: "#2b1900", soft: "#543807", ratio: 593 / 640 },
  recruiter: { from: "#9ff3c6", to: "#66d3bd", ink: "#063527", soft: "#0d4736", ratio: 599 / 640 },
  "customer-care": { from: "#f6b2cf", to: "#c4a9f7", ink: "#33103a", soft: "#4a2152", ratio: 605 / 640 },
  sales: { from: "#c0abff", to: "#dcc0ff", ink: "#23104f", soft: "#38206e", ratio: 568 / 640 },
  marketing: { from: "#ffc09a", to: "#ff9d94", ink: "#3a0f0a", soft: "#551a12", ratio: 506 / 640 },
  quality: { from: "#93e0ff", to: "#8cc4ff", ink: "#06263f", soft: "#0c3a5c", ratio: 602 / 640 },
  retention: { from: "#ffb0dd", to: "#cbb4ff", ink: "#370f35", soft: "#4e1f4c", ratio: 569 / 640 },
  prospector: { from: "#b9c4ff", to: "#9aa8fb", ink: "#121a4d", soft: "#202a66", ratio: 561 / 640 },
};

export function agentWash(agent: AgentId): React.CSSProperties {
  const { from, to, ink } = LOOK[agent];
  return { color: ink, background: `radial-gradient(120% 90% at 12% 0%, rgb(255 255 255 / .7), transparent 55%), radial-gradient(90% 80% at 100% 100%, rgb(255 255 255 / .3), transparent 60%), linear-gradient(155deg, ${from}, ${to})` };
}

/** The quieter ink on an agent's own colours. */
export const agentSoft = (agent: AgentId) => LOOK[agent].soft;

/** Head and shoulders, cut out of the portrait's circle. Size it by height; it stands on the panel's bottom edge. */
export function AgentBust({ agent, className }: { agent: AgentId; className?: string }) {
  return <Image src={`/agents/bust/${agent}.webp`} alt="" width={Math.round(640 * LOOK[agent].ratio)} height={640} unoptimized className={cn("pointer-events-none w-auto max-w-none select-none", className)} />;
}

export function AgentPanel({ agent, title, children, action, className }: { agent: AgentId; /** What matters most on this page right now, in a sentence. */ title: string; children?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} data-agent-panel={agent} className={cn("relative isolate overflow-hidden rounded-3xl", className)} style={agentWash(agent)}>
      <div className="flex min-h-40 items-stretch gap-6 @2xl/main:min-h-44">
        <div className="grid min-w-0 flex-1 content-center gap-4 py-6 ps-5 @2xl/main:py-7 @2xl/main:ps-8">
          <div className="min-w-0 @max-2xl/main:pe-28">
            <p role="status" className="font-heading text-[1.6rem] leading-[1.1] font-semibold tracking-[-0.035em] text-balance @2xl/main:text-[2.25rem]">
              {title}
            </p>
            {children ? (
              <div className="mt-2 text-sm leading-relaxed text-pretty @2xl/main:text-base" style={{ color: LOOK[agent].soft }}>
                {children}
              </div>
            ) : null}
          </div>
          {action ? <div className="flex flex-wrap items-center gap-2 @2xl/main:hidden">{action}</div> : null}
        </div>
        {/* Standing on the panel's bottom edge: beside the words, or behind their corner where there's no room. */}
        <AgentBust agent={agent} className="absolute right-0 bottom-0 -z-10 h-32 self-end @2xl/main:static @2xl/main:z-auto @2xl/main:h-40 @2xl/main:shrink-0" />
        {action ? <div className="hidden shrink-0 items-center gap-2 pe-8 @2xl/main:flex">{action}</div> : <span aria-hidden className="hidden w-6 @2xl/main:block" />}
      </div>
    </section>
  );
}
