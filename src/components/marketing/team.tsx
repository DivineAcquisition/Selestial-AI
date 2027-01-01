/**
 * "Where could you use a hand?": three kinds of work, each drawn by the agents who do it (their own lines, joined into
 * one). Opening a row says what each of them does, what stays with the owner, and where to read more. Native disclosures
 * that close one another, so it reads and works without JavaScript; the first is open.
 */
import Link from "next/link";

import { AgentAvatar } from "@/components/app/agent";
import { Signature, THREAD } from "@/components/art/threads";
import { ArrowRight, ChevronDown } from "@/components/icons";
import { AvailabilityBadge } from "@/components/marketing/agentic";
import { agentPagePath } from "@/lib/marketing/agent-pages";
import { agentDisplayName, availabilityOf, type AgentId, type Sale } from "@/lib/marketing/catalog";
import { TEAM } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

/** The name beside the drawings, and three equal places for them, so the lines of every row meet the same edges. */
const row = "grid lg:grid-cols-[minmax(0,19rem)_repeat(3,minmax(0,1fr))]";

function Drawing({ agent, className }: { agent: AgentId; className?: string }) {
  return (
    <span className={cn("relative block", className)}>
      <Signature agent={agent} className="w-full" />
      <span aria-hidden className="absolute bottom-0 left-1/2 inline-flex -translate-x-1/2 max-lg:translate-y-1 rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${THREAD[agent]}` }}>
        <AgentAvatar agent={agent} size="xs" className="lg:size-7" />
      </span>
    </span>
  );
}

export function TeamRows({ sale }: { sale?: Sale }) {
  return (
    <div className="grid gap-4">
      {TEAM.groups.map((group, index) => {
        const agents = group.agents as readonly AgentId[];
        return (
          <details key={group.id} name="hands" open={index === 0} className="group overflow-hidden rounded-[28px] border border-[#ddd6f3] bg-card transition-colors open:border-2 open:border-[#6838ef]">
            <summary className={cn(row, "cursor-pointer list-none items-center gap-y-4 rounded-[26px] pt-5 focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-[#6838ef] lg:pt-6 [&::-webkit-details-marker]:hidden")}>
              <span className="flex items-start justify-between gap-3 px-5 max-lg:order-last max-lg:pb-5 lg:block lg:px-8">
                <span>
                  <span className="block font-display text-2xl leading-tight font-semibold tracking-[-0.03em] text-strong group-open:text-[#5126c7] lg:text-[1.75rem]">{group.label}</span>
                  <span className="mt-1 block text-[15px] text-muted-foreground">{agents.map(agentDisplayName).join(", ")}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-[#5126c7] max-lg:mt-1.5 lg:mt-3">
                  <span className="group-open:hidden max-lg:sr-only">See what they do</span>
                  <ChevronDown aria-hidden className="size-5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                </span>
              </span>
              {/* On a phone the drawings are one strip above the words. */}
              <span className={cn("max-lg:grid lg:contents", agents.length === 2 ? "max-lg:grid-cols-2 max-lg:px-[12%]" : "max-lg:grid-cols-3")} aria-hidden>
                {agents.map((agent) => (
                  <Drawing key={agent} agent={agent} className="lg:mb-5" />
                ))}
              </span>
            </summary>
            <div className={cn(row, "border-t border-border pt-5 pb-6 max-lg:gap-6 max-lg:px-5")}>
              <span className="max-lg:hidden" />
              {agents.map((agent) => (
                <div key={agent} className="lg:px-5" data-team-agent={agent}>
                  <h3 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-lg font-semibold text-strong">
                    <span className="inline-flex rounded-full lg:hidden" style={{ boxShadow: `0 0 0 2.5px ${THREAD[agent]}` }} aria-hidden>
                      <AgentAvatar agent={agent} size="sm" />
                    </span>
                    {agentDisplayName(agent)}
                    <AvailabilityBadge availability={availabilityOf(agent, sale)} />
                  </h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-strong">{TEAM.tasks[agent].task}</p>
                  <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                    <span className="font-semibold text-strong">{TEAM.yoursLabel}:</span> {TEAM.tasks[agent].yours}
                  </p>
                  <Link href={agentPagePath(agent)} data-cta-position={`agent-card-${agent}`} className="mt-1.5 inline-flex min-h-11 items-center gap-1.5 rounded text-sm font-semibold text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                    {TEAM.pageLink(agentDisplayName(agent))}
                    <ArrowRight aria-hidden className="size-4" />
                  </Link>
                </div>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
