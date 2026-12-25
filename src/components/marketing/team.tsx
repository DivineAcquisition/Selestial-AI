"use client";

/**
 * "Where could you use a hand?": three groups of work as tabs over the real catalog, and inside each the agents for
 * it. The chosen agent gets the full card look (its colour band and large portrait), one concrete task, what stays
 * with the owner, what it needs and a link to its page. Nothing moves by itself. Availability is catalog.ts's, and
 * the first agent of the first group is drawn on the server, so the section reads without JavaScript; every agent
 * also keeps a plain link to its page.
 */
import Image from "next/image";
import Link from "next/link";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import { agentPortrait } from "@/components/app/agent";
import { AgentBand } from "@/components/app/billing/agent-card";
import { ArrowRight } from "@/components/icons";
import { AvailabilityBadge } from "@/components/marketing/agentic";
import { INTEGRATIONS as CATALOG } from "@/lib/app/integrations";
import { agentPagePath } from "@/lib/marketing/agent-pages";
import { availabilityOf, agentDisplayName, type AgentId } from "@/lib/marketing/catalog";
import { AGENT_SUMMARY, TEAM } from "@/lib/marketing/content";
import { isLive } from "@/lib/marketing/integrations-page";
import { trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

/** Names of the live integrations an agent works with, in the order the copy lists them. */
export function connectionNames(ids: readonly string[]): string[] {
  return ids.filter(isLive).map((id) => CATALOG.find((item) => item.id === id)?.name.replace(/ \(formerly OpenPhone\)/, "") ?? id);
}

const GROUPS = TEAM.groups;

export function TeamSelector() {
  const [group, setGroup] = useState(0);
  const [picked, setPicked] = useState<AgentId>(GROUPS[0].agents[0]);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();
  const current = GROUPS[group];
  const agent = (current.agents as readonly AgentId[]).includes(picked) ? picked : current.agents[0];

  const choose = (index: number) => {
    setGroup(index);
    setPicked(GROUPS[index].agents[0]);
  };

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = GROUPS.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1) : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    tabs.current[target]?.focus();
    choose(target);
  };

  const summary = AGENT_SUMMARY[agent];
  const task = TEAM.tasks[agent];
  const name = agentDisplayName(agent);
  const connections = connectionNames(summary.connections);

  return (
    <div className="grid gap-6">
      <div role="tablist" aria-label={TEAM.groupsLabel} data-tray="lead" className="grid gap-1 rounded-2xl border border-[var(--tray-edge,var(--border))] bg-[var(--tray-fill,var(--muted))] p-1 shadow-[var(--tray-well,none)] sm:grid-cols-3">
        {GROUPS.map((item, index) => {
          const selected = index === group;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabs.current[index] = node;
              }}
              id={`${base}-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${base}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => choose(index)}
              onKeyDown={(event) => onKey(event, index)}
              className={cn(
                "flex min-h-12 items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-left text-[15px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#6838ef] motion-reduce:transition-none",
                selected ? trayOn : "text-muted-foreground hover:bg-card/60 hover:text-strong",
              )}
            >
              {item.label}
              <span className="flex shrink-0 -space-x-2" aria-hidden>
                {item.agents.map((id) => (
                  <Image key={id} src={agentPortrait(id)} alt="" width={56} height={56} className="size-7 rounded-full ring-2 ring-white" />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${current.id}`} className="grid gap-5 lg:grid-cols-12 lg:gap-8">
        {/* The agents for this work: a plain list, so each one has a path. */}
        <div className="lg:col-span-4">
          <p id={`${base}-agents`} className="text-sm font-medium text-[#4d4862]">
            {TEAM.agentsLabel}
          </p>
          <ul aria-labelledby={`${base}-agents`} className="mt-2 grid gap-1.5">
            {current.agents.map((id) => {
              const on = id === agent;
              return (
                <li key={id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPicked(id)}
                    className={cn(
                      "flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] motion-reduce:transition-none",
                      on ? "glass-lens border-brand-500/25" : "border-border bg-card hover:border-brand-500/30",
                    )}
                  >
                    <Image src={agentPortrait(id)} alt="" width={72} height={72} className="size-9 shrink-0 rounded-full object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-strong">{agentDisplayName(id)}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">{availabilityOf(id).label}</span>
                    </span>
                    {on ? <ArrowRight className="size-4 shrink-0 text-[#5126c7] max-lg:rotate-90" aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* The chosen agent, in its card look. */}
        <article className="overflow-hidden rounded-2xl bg-white shadow-[0_24px_50px_-34px_rgba(58,38,176,0.55)] ring-1 ring-[#7B57FA]/15 lg:col-span-8" data-team-agent={agent}>
          <AgentBand agent={agent} className="h-20 sm:h-24" />
          <div className="px-5 pb-6 sm:px-7">
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
              <span className="relative z-10 -mt-12 rounded-[1.35rem] bg-white p-1.5 shadow-[0_10px_24px_-12px_rgba(16,13,28,0.45)]">
                <Image src={agentPortrait(agent)} alt="" width={160} height={160} className="size-20 rounded-full object-cover" />
              </span>
              <div className="min-w-0 flex-1 pb-1">
                <h3 className="font-heading text-2xl leading-tight tracking-tight text-strong">{name}</h3>
                <AvailabilityBadge availability={availabilityOf(agent)} className="mt-1" />
              </div>
            </div>
            <dl className="mt-5 grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold tracking-[0.08em] text-[#5126c7] uppercase">{TEAM.taskLabel}</dt>
                <dd className="mt-1 text-[17px] leading-relaxed text-strong">{task.task}</dd>
              </div>
              <div className="border-t border-line-subtle pt-3">
                <dt className="text-xs font-semibold text-[#4d4862]">{TEAM.yoursLabel}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-strong">{task.yours}</dd>
              </div>
              <div className="border-t border-line-subtle pt-3">
                <dt className="text-xs font-semibold text-[#4d4862]">{TEAM.needsLabel}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-strong">
                  {summary.setup}
                  {connections.length ? <span className="text-muted-foreground"> Connects with {connections.join(", ")}.</span> : null}
                </dd>
              </div>
            </dl>
            <Link
              href={agentPagePath(agent)}
              data-cta-position={`agent-card-${agent}`}
              className="mt-6 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#7B57FA]/25 px-4 text-sm font-semibold text-strong transition-colors hover:border-[#7B57FA]/50 hover:bg-[#FAF8FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]"
            >
              {TEAM.pageLink(name)}
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}
