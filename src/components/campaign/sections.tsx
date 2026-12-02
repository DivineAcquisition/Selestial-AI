"use client";

import { useRef, useState } from "react";

import { AgentMark } from "@/components/marketing/agent-mark";
import { useInViewSequence } from "@/components/marketing/motion";
import { BURDEN, CONTROL, COORDINATED, FAQ } from "@/lib/campaign/ai-team";
import { EXAMPLE_LABEL } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

const card = "rounded-2xl border border-[#ebe6fb] bg-white shadow-[0_18px_50px_-38px_rgba(81,38,199,0.5)]";

function ExampleTag() {
  return <span className="rounded-full border border-[#e2d9ff] bg-[#eee8ff] px-2.5 py-1 text-[11px] font-semibold text-[#5126c7]">{EXAMPLE_LABEL}</span>;
}

/** Each familiar situation, and the agent that takes it on. */
export function BurdenCards() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {BURDEN.cards.map((item, index) => (
        <li key={item.agent} className={cn(card, "flex flex-col overflow-hidden", index === 0 && "lg:col-span-1")}>
          <div className="bg-[#f8f9fc] px-5 pt-5 pb-4">
            <p className="text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">Without help</p>
            <p className="mt-2 text-[15px] leading-relaxed text-strong">{item.pain}</p>
          </div>
          <div className="flex flex-1 flex-col gap-3 border-t border-[#ebe6fb] px-5 pt-4 pb-5">
            <div className="flex items-center gap-2.5">
              <AgentMark id={item.agent} size="md" live />
              <p className="font-heading text-[17px] tracking-tight text-strong">{item.name}</p>
            </div>
            <p className="text-[14.5px] leading-relaxed text-muted-foreground">{item.response}</p>
          </div>
        </li>
      ))}
      <li className={cn(card, "flex flex-col justify-center gap-2 bg-[linear-gradient(140deg,#f3efff_0%,#ffffff_70%)] p-5")}>
        <p className="font-heading text-[17px] leading-snug tracking-tight text-strong">One team, sharing one record of your business.</p>
        <p className="text-[14.5px] leading-relaxed text-muted-foreground">Each agent owns its part, works from the same customers, cleaners and schedule, and brings you the decisions that need your judgment.</p>
      </li>
    </ul>
  );
}

/** One booking followed across agents. Steps appear in turn as it scrolls into view; reduced motion shows them all. */
export function CoordinatedExample() {
  const ref = useRef<HTMLOListElement>(null);
  const shown = useInViewSequence(ref, COORDINATED.steps.length, 900);
  return (
    <div className={cn(card, "p-4 sm:p-6")}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-strong">{COORDINATED.intro}</p>
        <ExampleTag />
      </div>
      <ol ref={ref} className="grid gap-3">
        {COORDINATED.steps.map((step, index) => {
          const visible = index < shown;
          return (
            <li key={index} className={cn("grid gap-3 rounded-xl border border-border bg-white p-4 transition-[opacity,transform] duration-500 motion-reduce:transition-none md:grid-cols-[minmax(0,1fr)_10rem_minmax(0,1.3fr)_minmax(0,1fr)] md:items-start", visible ? "opacity-100" : "translate-y-1 opacity-40")}>
              <Cell label={COORDINATED.columns.trigger}>{step.trigger}</Cell>
              <Cell label={COORDINATED.columns.owner}>
                <span className="inline-flex items-center gap-2 font-medium text-strong">
                  <AgentMark id={step.agent} size="sm" />
                  {step.agent === "customer-care" ? "Care" : step.agent[0].toUpperCase() + step.agent.slice(1)}
                </span>
              </Cell>
              <Cell label={COORDINATED.columns.action}>{step.action}</Cell>
              <Cell label={COORDINATED.columns.owner_needed}>
                {step.needs ? (
                  <span className="block rounded-lg border border-[#f3d9a4] bg-[#fff8ea] px-2.5 py-1.5 text-[13.5px] text-[#7a4d00]">{step.needs}</span>
                ) : (
                  <span className="text-muted-foreground">Nothing</span>
                )}
              </Cell>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 text-[14px] leading-relaxed text-strong">
      <p className="mb-1 text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">{label}</p>
      {children}
    </div>
  );
}

type Level = (typeof CONTROL.levels)[number]["id"];

/** An illustrative permissions panel. It holds its own state and changes nothing anywhere. */
export function PermissionsPanel() {
  const [levels, setLevels] = useState<Record<string, Level>>(() => Object.fromEntries(CONTROL.rows.map((row) => [row.id, row.level as Level])));
  return (
    <div className={cn(card, "p-4 sm:p-6")}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-heading text-[17px] tracking-tight text-strong">{CONTROL.panelTitle}</h3>
        <ExampleTag />
      </div>
      <ul className="mt-4 grid gap-3">
        {CONTROL.rows.map((row) => (
          <li key={row.id} className="rounded-xl border border-border bg-[#fcfcfe] p-3 sm:p-4">
            <fieldset>
              <legend className="flex items-center gap-2.5 text-[14.5px] font-medium text-strong">
                <AgentMark id={row.agent} size="sm" />
                {row.label}
              </legend>
              <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {CONTROL.levels.map((level) => {
                  const checked = levels[row.id] === level.id;
                  return (
                    <label key={level.id} className={cn("relative flex min-h-10 cursor-pointer items-center justify-center rounded-lg border px-2 py-1.5 text-center text-[12.5px] leading-tight font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#6838ef]/60", checked ? "border-[#6838ef] bg-[#eee8ff] text-[#5126c7]" : "border-border bg-white text-muted-foreground hover:text-strong")}>
                      <input type="radio" className="sr-only" name={`perm-${row.id}`} value={level.id} checked={checked} onChange={() => setLevels((now) => ({ ...now, [row.id]: level.id }))} />
                      {level.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-muted-foreground">{CONTROL.note}</p>
    </div>
  );
}

export function CampaignFaq() {
  return (
    <div className="divide-y divide-border border-y border-border">
      {FAQ.items.map((item) => (
        <details key={item.q} className="group py-1">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-md py-4 text-left font-heading text-[16px] tracking-tight text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] sm:text-[17px] [&::-webkit-details-marker]:hidden">
            {item.q}
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-45 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M8 3v10M3 8h10" />
            </svg>
          </summary>
          <p className="max-w-3xl pb-5 text-[15px] leading-relaxed text-muted-foreground">{item.a}</p>
        </details>
      ))}
    </div>
  );
}
