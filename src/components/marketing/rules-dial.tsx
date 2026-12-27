"use client";

/**
 * "How much should it do without you?": one slider, and one customer's text answered four ways. The levels and their names
 * are the app's own (LEVEL_WORDS); the words are CONTROL.slider in content.ts, all of them in the page's HTML. It changes
 * and sends nothing.
 */
import { useState } from "react";

import { AgentBust, agentWash } from "@/components/app/agent-panel";
import { BigSlider } from "@/components/marketing/big-slider";
import { CheckCircle2, Hand, Mail, ScrollTextIcon, type LucideIcon } from "@/components/icons";
import { CONTROL, EXAMPLE_LABEL, LEVEL_WORDS, type LevelId } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

const S = CONTROL.slider;
const LEVELS = Object.keys(LEVEL_WORDS) as LevelId[];
const ICON: Record<LevelId, LucideIcon> = { off: Mail, propose: Hand, execute_and_report: CheckCircle2, execute: CheckCircle2 };
const STOPS = LEVELS.map((id) => ({ id, name: LEVEL_WORDS[id].label, note: S.stops[id].short }));

export function RulesDial({ className }: { className?: string }) {
  const [index, setIndex] = useState(LEVELS.indexOf(S.start));
  const level = LEVELS[index];
  return (
    <div className={cn("relative isolate overflow-hidden rounded-[2rem] px-4 pt-7 text-[#23104f] sm:rounded-[3rem] sm:px-10 sm:pt-12 lg:px-16", className)} style={agentWash(S.agent)} data-rules-dial={level}>
      <BigSlider label={S.label} stops={STOPS} value={index} onChange={setIndex} fill="linear-gradient(90deg,#c9b4ff,#5a2bdc)" knob="#5a2bdc" ink="#23104f" quiet="#38206e" />

      <div className="relative mt-7 grid gap-3 sm:mt-10 lg:min-h-[25rem] lg:grid-cols-[1fr_22rem_1fr] lg:gap-6">
        <div className="flex items-end gap-2.5 justify-self-start lg:mt-10 lg:self-start">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(145deg,#ffe1b8,#f9b678)] text-[13px] font-bold text-[#7a4310] sm:size-10">
            {S.customer.initials}
          </span>
          <p className="rounded-[1.25rem] rounded-bl-md bg-white px-4 py-3 text-base leading-snug font-medium text-[#1d1533] shadow-[0_14px_30px_-16px_rgb(43_24_102/.4)]">
            <span className="sr-only">{S.customer.name} asks: </span>
            {S.ask}
          </p>
        </div>
        <AgentBust agent={S.agent} className="order-last mx-auto h-48 self-end sm:h-64 lg:order-none lg:h-[24.5rem]" />
        {/* All four answers share one cell, so the panel keeps its height while the slider moves. */}
        <div className="grid lg:self-start" aria-live="polite">
          {LEVELS.map((id) => {
            const stop = S.stops[id];
            const Icon = ICON[id];
            const on = id === level;
            return (
              <div key={id} data-level={id} aria-hidden={!on} className={cn("col-start-1 row-start-1 self-start rounded-[1.75rem] bg-white p-5 text-[#1d1533] shadow-[0_40px_70px_-36px_rgb(35_16_79/.75)] sm:p-6", on ? "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300" : "invisible")}>
                <p className="flex items-center gap-2 text-base font-semibold text-[#5126c7]">
                  <Icon className="size-5" aria-hidden />
                  {stop.state}
                </p>
                {id === "off" ? null : <p className="mt-2.5 text-lg leading-snug font-medium sm:text-xl">“{S.reply}”</p>}
                {stop.note ? (
                  <p className={cn("flex items-start gap-2", id === "off" ? "mt-2.5 text-lg leading-snug font-medium sm:text-xl" : "mt-4 rounded-2xl bg-[#f1ebff] px-3.5 py-3 text-[15px] leading-snug")}>
                    {id === "off" ? null : id === "execute" ? <ScrollTextIcon className="mt-0.5 size-4 shrink-0 text-[#5126c7]" aria-hidden /> : <Mail className="mt-0.5 size-4 shrink-0 text-[#5126c7]" aria-hidden />}
                    {stop.note}
                  </p>
                ) : null}
                {/* The two buttons Approvals gives the owner, drawn rather than pressed. */}
                {id === "propose" ? (
                  <p className="mt-4 flex gap-2.5 text-base font-semibold">
                    <span className="inline-flex min-h-12 items-center rounded-2xl bg-[linear-gradient(180deg,#7a52f4,#5a2bdc)] px-5 text-white">{S.buttons[0]}</span>
                    <span className="inline-flex min-h-12 items-center rounded-2xl px-5 ring-1 ring-[#ddd6f0]">{S.buttons[1]}</span>
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <p className="absolute right-5 bottom-4 text-xs font-medium text-[#38206e] sm:right-8">{EXAMPLE_LABEL}</p>
    </div>
  );
}
