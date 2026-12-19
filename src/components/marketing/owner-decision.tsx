"use client";

/**
 * One decision brought to the owner: a discount above their limit. The visitor makes the choice; nothing is chosen
 * for them, nothing plays by itself and nothing is sent. Each option shows the reply Sales would send and what the
 * record would say, with a way to choose again. Drawn waiting on the server, so it reads without JavaScript.
 */
import { useId, useState } from "react";

import { CheckCircle2, Hand, RotateCcw } from "@/components/icons";
import { Chip, Face } from "@/components/marketing/showcase";
import { agentName } from "@/lib/marketing/agents";
import { CONTROL } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

const D = CONTROL.decision;
type OptionId = (typeof D.options)[number]["id"];

export function OwnerDecision({ className }: { className?: string }) {
  const [chosen, setChosen] = useState<OptionId | null>(null);
  const base = useId();
  const option = D.options.find((item) => item.id === chosen) ?? null;

  return (
    <div className={cn("overflow-hidden rounded-2xl bg-white text-left shadow-[0_24px_50px_-34px_rgba(36,22,104,0.5)] ring-1 ring-[#100D1C]/[0.07]", className)} data-owner-decision>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEEAF7] px-4 py-3 sm:px-5">
        <span className="inline-flex items-center gap-2 text-xs font-medium text-[#4d4862]">
          <Face agent={D.agent} size="sm" />
          {agentName(D.agent)}
        </span>
        <span className="flex items-center gap-2">
          {option ? (
            <Chip tone="done">
              <CheckCircle2 className="size-3" aria-hidden />
              Decided by you
            </Chip>
          ) : (
            <Chip tone="needs">
              <Hand className="size-3" aria-hidden />
              {D.label}
            </Chip>
          )}
          <span className="rounded-md border border-[#E4E0EE] px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.1em] text-[#6b6580] uppercase">{D.example}</span>
        </span>
      </div>

      <div className="px-4 pt-4 pb-5 sm:px-5">
        <p className="text-[17px] leading-snug font-semibold text-[#100D1C]">
          {D.request} <span className="text-amber-900">{D.limit}</span>
        </p>
        <p className="mt-1 text-sm text-[#5E5872]">{D.why}</p>

        <p id={`${base}-prompt`} className="mt-4 text-sm font-medium text-[#100D1C]">
          {D.prompt}
        </p>
        <div role="group" aria-labelledby={`${base}-prompt`} className="mt-2 grid gap-2 sm:grid-cols-2">
          {D.options.map((item) => {
            const selected = chosen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setChosen(item.id)}
                data-decision={item.id}
                className={cn(
                  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] motion-reduce:transition-none",
                  selected ? "border-[#5126c7] bg-[#5126c7] text-white" : chosen ? "border-[#E4E0EE] bg-white text-[#5E5872] hover:text-[#100D1C]" : "border-[#6838ef]/40 bg-white text-[#100D1C] hover:bg-[#F7F4FF]",
                )}
              >
                {selected ? <CheckCircle2 className="size-4" aria-hidden /> : null}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* The preview keeps its space whether or not a choice is made, so nothing below moves. */}
        <div className="mt-4 grid min-h-[9.5rem] rounded-xl border border-dashed border-[#E4E0EE] bg-[#FBFAFE] p-3.5" aria-live="polite">
          {option ? (
            <div key={option.id} className="grid content-start gap-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
              <p className="text-xs font-semibold text-[#4d4862]">{D.previewLabel}</p>
              <p className="ml-auto max-w-[92%] rounded-2xl rounded-tr-md bg-[#5B2FE0] px-4 py-2.5 text-sm leading-relaxed text-white">{option.reply}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-xs text-[#4d4862]">{option.record}</p>
                <button type="button" onClick={() => setChosen(null)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-[#5126c7] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                  <RotateCcw className="size-3.5" aria-hidden />
                  {D.reset}
                </button>
              </div>
              <span className="sr-only">{D.live(option.label)}</span>
            </div>
          ) : (
            <p className="self-center text-center text-sm text-[#5E5872]">Pick a reply to see what Sales would send.</p>
          )}
        </div>
      </div>
    </div>
  );
}
