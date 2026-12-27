"use client";

/**
 * Two sides of one conversation: the phone it reaches, and what the agent does meanwhile. Three moments, one press each; it
 * opens on the last, so everything is on the page without JavaScript.
 */
import { useState } from "react";

import { AgentBust, agentSoft, agentWash } from "@/components/app/agent-panel";
import { Check, Hand } from "@/components/icons";
import { PREVIEW_COMPANY, type SidesPreview } from "@/lib/marketing/agent-previews";
import { cn } from "@/lib/utils";

import { Handset, OpenHouse, Room, Text } from "./art";

const later = (shown: boolean) => cn("motion-safe:transition-opacity motion-safe:duration-500", !shown && "opacity-0");
const Slot = ({ words, state }: { words: string; state: "open" | "taken" | "picked" }) => (
  <span className={cn("rounded-2xl py-3.5 text-center text-base font-semibold sm:text-lg", state === "picked" ? "bg-[#1a1430] text-white" : state === "taken" ? "bg-white/40 line-through opacity-70" : "bg-white text-[#1d1533]")}>{words}</span>
);

function SalesWork({ step }: { step: number }) {
  return (
    <>
      <div className="flex items-end justify-between gap-4">
        <p className="text-base font-semibold sm:text-lg">
          Room by room, from your own list
          <span className={cn("block font-heading text-[4.75rem] leading-[.95] font-bold tracking-[-0.06em] sm:text-[6.5rem]", later(step >= 1))}>$185</span>
        </p>
        <p className={cn("hidden text-right text-base leading-relaxed font-medium sm:block", later(step >= 1))}>
          Starts at $120
          <br />2 more bedrooms, $40
          <br />1 more bathroom, $25
        </p>
      </div>
      <OpenHouse className="mt-4" tags={step >= 1 ? { bed2: "+$20", bed3: "+$20", bath2: "+$25" } : {}} />
      <p className="mt-5 mb-2.5 text-base font-semibold sm:text-lg">Friday, and who’s really free</p>
      <div className="grid grid-cols-4 gap-2">
        <Slot words="8 AM" state="taken" />
        <Slot words="9 AM" state={step >= 2 ? "picked" : "open"} />
        <Slot words="1 PM" state="open" />
        <Slot words="3 PM" state="taken" />
      </div>
    </>
  );
}

function RetentionWork({ step }: { step: number }) {
  return (
    <>
      <div className="relative overflow-hidden rounded-[1.75rem] ring-8 ring-white">
        <Room id="bath" className="h-52 w-full sm:h-72" />
        <span className={cn("absolute right-4 bottom-4 flex items-center gap-2 rounded-full px-4 py-2 text-base font-semibold", step >= 2 ? "bg-[#12805f] text-white" : "bg-[#ffc861] text-[#3a2300]")}>
          {step >= 2 ? <Check className="size-5" aria-hidden /> : null}
          {step >= 2 ? "Sam says it’s right" : "The shower"}
        </span>
      </div>
      <ul className="mt-6 grid gap-2.5 text-lg font-semibold">
        <li className="rounded-[1.25rem] bg-white px-4 py-3.5 text-[#1d1533]">
          Monday’s visit
          <span className="block text-base font-normal text-[#554d6d]">Shower ticked, no photo of it</span>
        </li>
        <li className={cn("flex items-center gap-3 rounded-[1.25rem] px-4 py-3.5", step >= 1 ? "bg-[#1a1430] text-white" : "bg-[#fff0c9] text-[#5a3800]")}>
          <Hand className="size-6 shrink-0" aria-hidden />
          <span>
            {step >= 1 ? "You said yes" : "Asking you first"}
            <span className="block text-base font-normal">A visit back costs you money, so it’s your call</span>
          </span>
        </li>
      </ul>
      <p className="mt-5 mb-2.5 text-base font-semibold sm:text-lg">When the crew can come back</p>
      <div className="grid grid-cols-3 gap-2">
        <Slot words="Wed 9" state="taken" />
        <Slot words="Thu 10" state={step >= 1 ? "picked" : "open"} />
        <Slot words="Fri 1" state="open" />
      </div>
    </>
  );
}

const DAYS = [
  { day: "Mon", full: 100 },
  { day: "Tue", full: 34 },
  { day: "Wed", full: 58 },
  { day: "Thu", full: 92 },
  { day: "Fri", full: 100 },
];

function MarketingWork({ step }: { step: number }) {
  const checks = [
    { words: "“Insured”. You confirmed it", ok: true },
    { words: "“Eco products”. Left out until you do", ok: false },
  ];
  return (
    <>
      <p className="text-base font-semibold sm:text-lg">Next week, how full you are</p>
      <div className="mt-3 grid h-56 grid-cols-5 gap-2.5 sm:h-72 sm:gap-4">
        {DAYS.map(({ day, full }) => (
          <div key={day} className="flex flex-col gap-2 text-center text-base font-semibold">
            <div className={cn("relative flex-1 overflow-hidden rounded-2xl", day === "Tue" ? "bg-white ring-4 ring-[#1a1430]" : "bg-white/50")}>
              <span className={cn("absolute inset-x-0 bottom-0 rounded-2xl", day === "Tue" ? "bg-[#ffc861]" : "bg-[#ff7d6b]")} style={{ height: `${full}%` }} />
              {day === "Tue" ? <span className="absolute inset-x-0 top-3 text-sm leading-tight font-bold text-[#1d1533] sm:text-base">2 crews free</span> : null}
            </div>
            {day}
          </div>
        ))}
      </div>
      <p className={cn("mt-6 mb-2.5 text-base font-semibold sm:text-lg", later(step >= 1))}>Only says what’s true</p>
      <ul className={cn("grid gap-2.5", later(step >= 1))}>
        {checks.map((check) => (
          <li key={check.words} className="flex items-center gap-3 rounded-[1.25rem] bg-white px-4 py-3.5 text-lg leading-tight font-semibold text-[#1d1533]">
            <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-white", check.ok ? "bg-[#12805f]" : "bg-[#8d86a0]")}>{check.ok ? <Check className="size-5" aria-hidden /> : <span aria-hidden className="h-1 w-3.5 rounded bg-white" />}</span>
            {check.words}
          </li>
        ))}
      </ul>
      <p className={cn("mt-2.5 flex items-center gap-3 rounded-[1.25rem] px-4 py-3.5 text-lg leading-tight font-semibold", step >= 2 ? "bg-[#1a1430] text-white" : "bg-[#fff0c9] text-[#5a3800]")}>
        <Hand className="size-6 shrink-0" aria-hidden />
        {step >= 2 ? "You launched it, in your own ad account" : "Nothing runs until you launch it"}
      </p>
    </>
  );
}

function AdOnPhone({ step }: { step: number }) {
  return (
    <div className="px-3">
      <div className="mb-3 flex gap-2">
        {["#ffc7b0", "#cfdcf6", "#d9edcc", "#e6d8fb", "#f5e3ae"].map((tone) => (
          <span key={tone} className="size-12 rounded-full" style={{ background: tone }} />
        ))}
      </div>
      <div className={cn("overflow-hidden rounded-[1.5rem] shadow-[0_0_0_1.5px_#e7e0f6]", later(step >= 1))}>
        <p className="flex items-center gap-2.5 px-4 py-3 text-base leading-tight font-semibold">
          <span className="grid size-9 place-items-center rounded-full bg-[#ff8f78] text-sm font-bold text-[#3a0f0a]">HC</span>
          <span>
            {PREVIEW_COMPANY}
            <span className="block text-sm font-normal text-[#625a7c]">{step >= 2 ? "Sponsored" : "Draft"}</span>
          </span>
        </p>
        <Room id="living" className="h-52 w-full" />
        <div className="p-4">
          <p className="font-heading text-2xl font-semibold tracking-[-0.03em]">Tuesdays are open.</p>
          <p className="mt-1 text-base leading-snug text-[#554d6d]">A standard clean from $120, by insured local cleaners.</p>
          <span className="mt-3 block rounded-xl bg-[#c8352a] py-3 text-center text-base font-semibold text-white">Get a quote</span>
        </div>
      </div>
      <div className="mt-3 h-40 rounded-[1.5rem] bg-[#f3f1f8]" />
    </div>
  );
}

const WORK = { sales: SalesWork, retention: RetentionWork, marketing: MarketingWork };
export type SidesAgent = keyof typeof WORK;
const PHONE_SIDE: Record<SidesAgent, string> = { sales: "bg-[linear-gradient(160deg,#dff0ff,#a9d3fb)] text-[#0f2f63]", retention: "bg-[linear-gradient(160deg,#fff0c9,#ffd58a)] text-[#4a2c00]", marketing: "bg-[linear-gradient(160deg,#e4f8ec,#a9e3c8)] text-[#0b3a2b]" };

export function TwoSides({ agent, name, preview }: { agent: SidesAgent; name: string; preview: SidesPreview }) {
  const [step, setStep] = useState(preview.moments.length - 1);
  const Work = WORK[agent];
  return (
    <div data-two-sides={preview.moments[step].id}>
      <div role="group" aria-label="Moments" className="mx-auto mb-4 grid max-w-3xl gap-2 rounded-[1.75rem] bg-[#eee7ff] p-2 sm:mb-6" style={{ gridTemplateColumns: `repeat(${preview.moments.length}, minmax(0, 1fr))` }}>
        {preview.moments.map((moment, index) => (
          <button key={moment.id} type="button" aria-pressed={index === step} onClick={() => setStep(index)} className={cn("min-h-12 rounded-[1.25rem] px-2 text-[15px] leading-tight font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] sm:text-lg", index === step ? "bg-[#1a1430] text-white" : "text-[#38206e] hover:bg-white/60")}>
            {moment.name}
          </button>
        ))}
      </div>
      <div className="grid overflow-hidden rounded-[2rem] sm:rounded-[3rem] lg:grid-cols-[1fr_1.18fr]">
        <div className={cn("relative h-[44rem] overflow-hidden px-4 pt-7 lg:h-auto lg:pt-12", PHONE_SIDE[agent])}>
          <h3 className="mb-5 text-center text-lg font-semibold sm:text-xl">{preview.phone}</h3>
          <Handset time={preview.time} className="mx-auto h-[56rem] w-full max-w-[21.5rem] lg:absolute lg:left-1/2 lg:-translate-x-1/2">
            {agent === "marketing" ? (
              <AdOnPhone step={step} />
            ) : (
              <div className="px-3.5">
                <p className="mb-4 text-center text-[15px] font-semibold">
                  <span aria-hidden className="mx-auto mb-1.5 grid size-12 place-items-center rounded-full bg-[linear-gradient(145deg,#d8d0ff,#a694fb)] text-lg font-bold text-[#3a2391]">
                    H
                  </span>
                  {PREVIEW_COMPANY}
                </p>
                <div className="grid gap-2.5">
                  {preview.thread.map((message) => (
                    <Text key={message.words} mine={message.mine} className={later(message.at <= step)}>
                      {message.words}
                    </Text>
                  ))}
                </div>
              </div>
            )}
          </Handset>
        </div>
        <div className="relative p-5 pt-7 sm:p-10 lg:p-12 xl:p-14" style={agentWash(agent)}>
          <div className="mb-4 flex items-center gap-2.5">
            <span className="grid size-10 place-items-end overflow-hidden rounded-full bg-white/70">
              <AgentBust agent={agent} className="mx-auto h-9" />
            </span>
            <h3 className="text-lg font-semibold sm:text-xl">
              <span style={{ color: agentSoft(agent) }}>Meanwhile,</span> {name}
            </h3>
          </div>
          <Work step={step} />
        </div>
      </div>
    </div>
  );
}
