"use client";

import { useState } from "react";

import { AgentMark } from "@/components/marketing/agent-mark";
import { BURDEN, CONTROL, FAQ, MOVING, SETUP } from "@/lib/campaign/ai-team";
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

const AGENT_NAMES: Record<string, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention", "customer-care": "Care" };

/** Four everyday pieces of follow-through, one per agent, each labelled as an example. */
export function WorkMoving() {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {MOVING.flows.map((flow) => (
        <li key={flow.agent} className={cn(card, "flex flex-col p-5 sm:p-6")}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <AgentMark id={flow.agent} size="md" live />
              <div>
                <p className="text-[12px] font-semibold tracking-[0.12em] text-[#5126c7] uppercase">{AGENT_NAMES[flow.agent]}</p>
                <h3 className="font-heading text-[18px] leading-snug tracking-tight text-strong">{flow.title}</h3>
              </div>
            </div>
            <ExampleTag />
          </div>
          <ol className="mt-5 grid gap-0">
            {flow.steps.map((step, index) => {
              const last = index === flow.steps.length - 1;
              return (
                <li key={step} className="relative flex gap-3 pb-3.5 last:pb-0">
                  {!last ? <span aria-hidden className="absolute top-5 bottom-0 left-[9px] w-px bg-[#e2d9ff]" /> : null}
                  <span aria-hidden className={cn("relative mt-0.5 grid size-[19px] shrink-0 place-items-center rounded-full border", last ? "border-[#6838ef] bg-[#6838ef] text-white" : "border-[#d9ccff] bg-white text-[#6838ef]")}>
                    {last ? (
                      <svg viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 8.5l2.5 2.5L12 5.5" />
                      </svg>
                    ) : (
                      <span className="size-1.5 rounded-full bg-current" />
                    )}
                  </span>
                  <p className={cn("text-[14.5px] leading-relaxed", last ? "font-medium text-strong" : "text-muted-foreground")}>{step}</p>
                </li>
              );
            })}
          </ol>
          <p className="mt-5 rounded-xl border border-[#ece6fd] bg-[#f8f6ff] px-3.5 py-2.5 text-[13.5px] leading-snug text-strong">
            <span className="font-semibold text-[#5126c7]">{MOVING.youLabel}: </span>
            {flow.you}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** What setup involves: five steps in the order the product runs them. */
export function SetupSteps() {
  return (
    <ol className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
      {SETUP.steps.map((step, index) => (
        <li key={step.title} className={cn(card, "relative flex flex-col p-5")}>
          <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-[#eee8ff] font-heading text-sm text-[#5126c7] tabular-nums">
            {index + 1}
          </span>
          <h3 className="mt-4 font-heading text-[17px] tracking-tight text-strong">{step.title}</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{step.body}</p>
        </li>
      ))}
    </ol>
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
