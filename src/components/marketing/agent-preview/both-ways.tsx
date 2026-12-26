"use client";

/**
 * The same evening, with the agent and without: a handle to pull across. On a wide page each half has its own phone; on a
 * narrow one the two are drawn over each other, and the handle uncovers one or the other. The handle is a range input, so
 * the arrow keys move it too.
 */
import { useState, type CSSProperties } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { Check, Hand } from "@/components/icons";
import type { WaysPreview } from "@/lib/marketing/agent-previews";
import { cn } from "@/lib/utils";

import { Handset, Person } from "./art";

export type WaysAgent = "customer-care" | "recruiter";

function Clock({ time, day }: { time: string; day: string }) {
  return (
    <p className="text-center text-base leading-snug">
      <span className="block font-heading text-[4.5rem] leading-none font-semibold tracking-[-0.05em]">{time}</span>
      {day}
    </p>
  );
}

function Before({ preview }: { preview: WaysPreview }) {
  return (
    <Handset time={preview.clock} ink="#fff" screen="bg-[linear-gradient(170deg,#5a478a,#1d1535)]" className="mx-auto h-[46rem] w-[20.5rem]">
      <Clock time={preview.clock} day={preview.day} />
      <ul className="mt-5 grid gap-2.5 px-3">
        {preview.rows.map((row) => (
          <li key={row.name} className="flex items-center gap-3 rounded-[1.4rem] bg-white/15 p-3">
            <Person name={row.name} />
            <p className="min-w-0 flex-1 text-[15px] leading-snug">
              <strong className="block font-semibold">{row.name}</strong>
              {row.before}
            </p>
            <span className="self-start text-[13px]">{row.ago}</span>
          </li>
        ))}
      </ul>
    </Handset>
  );
}

function After({ preview, screen }: { preview: WaysPreview; screen: string }) {
  return (
    <Handset time={preview.clock} ink="#1d1533" screen={screen} className="mx-auto h-[46rem] w-[20.5rem]">
      <Clock time={preview.clock} day={preview.day} />
      <ul className="mt-5 grid gap-2.5 px-3">
        {preview.rows.map((row) => {
          const Icon = row.yours ? Hand : Check;
          return (
            <li key={row.name} className="rounded-[1.4rem] bg-white p-3">
              <div className="flex items-center gap-3">
                <Person name={row.name} />
                <p className="min-w-0 text-[15px] leading-snug">
                  <strong className="block font-semibold">{row.name}</strong>
                  {row.after}
                </p>
              </div>
              <p className={cn("mt-2 flex items-center gap-2 rounded-xl px-3 py-2 text-[15px] leading-tight font-semibold", row.yours ? "bg-[#fff0c9] text-[#5a3800]" : "bg-[#d8f6e8] text-[#0b4a37]")}>
                <Icon className="size-4.5 shrink-0" aria-hidden />
                {row.result}
              </p>
            </li>
          );
        })}
      </ul>
    </Handset>
  );
}

/** Wide: centered in its own half. Narrow: laid over the whole panel, so the handle uncovers it. */
const inner = "absolute top-0 w-[100cqw] pt-7 lg:left-1/2 lg:right-auto lg:w-[26rem] lg:-translate-x-1/2 lg:pt-12";
const heading = "font-heading text-[1.7rem] leading-tight font-semibold tracking-[-0.04em] sm:text-4xl";

export function BothWays({ agent, preview }: { agent: WaysAgent; preview: WaysPreview }) {
  /** How much of the dark evening shows, from 12 to 88. Until it's touched, the page's width decides. */
  const [shown, setShown] = useState<number | null>(null);
  return (
    <div className="@container" data-both-ways>
      <div
        className="relative h-[50rem] overflow-hidden rounded-[2rem] [--at:10%] sm:rounded-[3rem] lg:h-[53rem] lg:[--at:50%]"
        style={shown === null ? undefined : ({ "--at": `calc(2.75rem + ${shown / 100} * (100% - 5.5rem))` } as CSSProperties)}
      >
        <div className="absolute inset-y-0 right-0 left-(--at) overflow-hidden" style={agentWash(agent)}>
          <div className={cn(inner, "right-0")}>
            <div className="mb-6 px-4 text-center">
              <h3 className={heading}>{preview.withIt.title}</h3>
              <p className="mx-auto mt-1 max-w-[17rem] text-base text-balance sm:max-w-none sm:text-lg">{preview.withIt.note}</p>
            </div>
            <After preview={preview} screen={agent === "recruiter" ? "bg-[linear-gradient(170deg,#e6fff3,#b4ecd8)]" : "bg-[linear-gradient(170deg,#ffe9f3,#dccbff)]"} />
          </div>
        </div>
        <div className="absolute inset-y-0 left-0 w-(--at) overflow-hidden bg-[linear-gradient(170deg,#3b2c5e,#17112b)] text-white">
          <div className={cn(inner, "left-0")}>
            <div className="mb-6 px-4 text-center">
              <h3 className={heading}>{preview.without.title}</h3>
              <p className="mt-1 text-base sm:text-lg">{preview.without.note}</p>
            </div>
            <Before preview={preview} />
          </div>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={shown ?? 50}
          onChange={(event) => setShown(Number(event.target.value))}
          aria-label={preview.slider}
          aria-valuetext={(shown ?? 50) < 40 ? preview.withIt.title : (shown ?? 50) > 60 ? preview.without.title : "Both"}
          className="peer absolute inset-0 z-10 size-full cursor-ew-resize touch-pan-y appearance-none bg-transparent opacity-0 [&::-moz-range-thumb]:size-[5.5rem] [&::-webkit-slider-thumb]:size-[5.5rem] [&::-webkit-slider-thumb]:appearance-none"
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-(--at) w-2 -translate-x-1/2 bg-white" />
        <span aria-hidden className="pointer-events-none absolute top-[54%] left-(--at) grid size-16 -translate-1/2 place-items-center rounded-full bg-white shadow-[0_26px_50px_-14px_rgb(20_10_50/.8)] outline-[#6838ef] peer-focus-visible:outline-4 peer-focus-visible:outline-offset-4 sm:size-[5.5rem]">
          <svg viewBox="0 0 46 32" fill="none" stroke="#1a1430" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className="w-8 sm:w-11">
            <path d="M14 4 4 16l10 12M32 4l10 12-10 12" />
          </svg>
        </span>
      </div>
    </div>
  );
}
