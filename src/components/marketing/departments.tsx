"use client";

/**
 * The agents, by department. Three tabs (Growth, Operations, Team), each with the department's purpose, its
 * agents with what each handles, what stays with the owner and what it needs, and one short flow played on the
 * handoff trail. Departments, agents and availability come from catalog.ts; connection names from the
 * product's integration list, live ones only.
 */
import { useReducedMotion } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { AgentBand } from "@/components/app/billing/agent-card";
import { ArrowRight, RotateCcw } from "@/components/icons";
import { AgentMark } from "@/components/marketing/agent-mark";
import { AvailabilityBadge, HandoffTrail, panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { INTEGRATIONS as CATALOG } from "@/lib/app/integrations";
import { agentPagePath } from "@/lib/marketing/agent-pages";
import { DEPARTMENT_VIEWS } from "@/lib/marketing/catalog";
import { AGENT_SUMMARY, DEPARTMENTS_SECTION, EXAMPLE_LABEL } from "@/lib/marketing/content";
import { isLive } from "@/lib/marketing/integrations-page";
import { cn } from "@/lib/utils";

const S = DEPARTMENTS_SECTION;

/** Names of the live integrations an agent works with, in the order the copy lists them. */
export function connectionNames(ids: readonly string[]): string[] {
  return ids.filter(isLive).map((id) => CATALOG.find((item) => item.id === id)?.name.replace(/ \(formerly OpenPhone\)/, "") ?? id);
}

export function Departments() {
  const [active, setActive] = useState(0);
  const [step, setStep] = useState(Number.POSITIVE_INFINITY);
  const reduce = useReducedMotion() ?? true;
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();
  const department = DEPARTMENT_VIEWS[active];
  const flow = S.flows[department.id];

  // Play the flow once when a tab is chosen: one handoff at a time, then hold.
  useEffect(() => {
    if (step >= flow.steps.length) return;
    const timer = window.setTimeout(() => setStep((value) => value + 1), step === 0 ? 400 : 1400);
    return () => window.clearTimeout(timer);
  }, [flow.steps.length, step]);

  const choose = (index: number) => {
    setActive(index);
    setStep(reduce ? Number.POSITIVE_INFINITY : 0);
  };

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = DEPARTMENT_VIEWS.length - 1;
    const target = event.key === "ArrowRight" ? (index === last ? 0 : index + 1) : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    tabs.current[target]?.focus();
    choose(target);
  };

  return (
    <div>
      <div role="tablist" aria-label="Departments" className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-muted p-1 sm:inline-grid sm:min-w-[32rem]">
        {DEPARTMENT_VIEWS.map((item, index) => {
          const selected = index === active;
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
                "flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#6838ef] sm:flex-row sm:gap-2",
                selected ? "bg-card text-strong shadow-sm" : "text-muted-foreground hover:text-strong",
              )}
            >
              {item.name}
              <span className="flex -space-x-1.5" aria-hidden>
                {item.agents.map((agent) => (
                  <AgentMark key={agent.id} id={agent.id} size="sm" />
                ))}
              </span>
              <span className="sr-only">, {item.agents.length === 1 ? "1 agent" : `${item.agents.length} agents`}</span>
            </button>
          );
        })}
      </div>

      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${department.id}`} className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]">
        <div>
          <p className="text-[15px] leading-relaxed text-muted-foreground sm:text-base">
            <span className="font-semibold text-strong">{department.name}: </span>
            {department.purpose}
          </p>
          <ul className="mt-4 grid gap-3">
            {department.agents.map((agent) => {
              const summary = AGENT_SUMMARY[agent.id];
              const connections = connectionNames(summary.connections);
              return (
                <li key={agent.id} className="overflow-hidden rounded-2xl bg-card shadow-[0_18px_40px_-30px_rgba(58,38,176,0.45)] ring-1 ring-[#7B57FA]/12">
                  {/* The agent's band and portrait tile, as on its card. */}
                  <AgentBand agent={agent.id} className="h-12" />
                  <div className="px-4 pb-4 sm:px-5 sm:pb-5">
                  <div className="flex flex-wrap items-end gap-3">
                    <span className="relative z-10 -mt-8 rounded-2xl bg-white p-1 shadow-[0_10px_24px_-12px_rgba(16,13,28,0.45)]">
                      <Image src={`/agents/${agent.id}.webp`} alt="" width={112} height={112} className="size-14 rounded-full object-cover" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-heading text-lg tracking-tight text-strong">{agent.name}</h3>
                      <AvailabilityBadge availability={agent.availability} className="mt-0.5" />
                    </div>
                    <Link href={agentPagePath(agent.id)} className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                      {S.pageLink(agent.name)}
                      <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-strong sm:text-[15px]">{summary.does}</p>
                  <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                    <div className="rounded-lg bg-background px-3 py-2">
                      <dt className="text-xs font-medium text-muted-foreground">{S.staysLabel}</dt>
                      <dd className="mt-0.5 leading-snug text-strong">{summary.staysWithYou}</dd>
                    </div>
                    <div className="rounded-lg bg-background px-3 py-2">
                      <dt className="text-xs font-medium text-muted-foreground">{S.setupLabel}</dt>
                      <dd className="mt-0.5 leading-snug text-strong">
                        {summary.setup}
                        {connections.length ? <span className="text-muted-foreground"> Connects with {connections.join(", ")}.</span> : null}
                      </dd>
                    </div>
                  </dl>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="self-start rounded-2xl border border-border bg-card p-4 sm:p-5 lg:sticky lg:top-24">
          <div className="flex items-center justify-between gap-3">
            <p className={panelLabel}>{flow.title}</p>
            <Badge variant="outline" size="sm">
              {EXAMPLE_LABEL}
            </Badge>
          </div>
          <HandoffTrail className="mt-4" orientation="vertical" active={Math.min(step, flow.steps.length)} animate={!reduce} steps={flow.steps.map((item) => ({ agent: item.agent, label: item.label, detail: item.detail }))} />
          <button type="button" onClick={() => setStep(reduce ? Number.POSITIVE_INFINITY : 0)} className="mt-4 inline-flex items-center gap-1.5 rounded text-xs font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            <RotateCcw className="size-3.5" aria-hidden />
            Replay
          </button>
          <ul className="mt-5 grid gap-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
            {S.legend.map((item) => (
              <li key={item.kind} className="flex items-start gap-2">
                <AvailabilityBadge availability={{ kind: item.kind, plan: "", label: item.kind === "included" ? "Included" : "Early-user bonus" }} className="shrink-0" />
                {item.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
