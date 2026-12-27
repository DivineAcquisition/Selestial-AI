"use client";

/**
 * Drag through one job: a slider over its moments, a scene that follows it, and a card with what was said and done. Every
 * moment's words are in the page's HTML. The scene is the place the work happens: the town for Dispatch and Prospector, the
 * house for Quality.
 */
import { useState } from "react";

import { agentPortrait } from "@/components/app/agent";
import { Building2, Check, Home } from "@/components/icons";
import { BigSlider } from "@/components/marketing/big-slider";
import type { DragPreview } from "@/lib/marketing/agent-previews";
import { cn } from "@/lib/utils";

import { OpenHouse, Person, TownMap } from "./art";
import { Blocks } from "./blocks";

/** A place on the 1360 by 700 map. */
type Spot = { x: number; y: number };
const at = ({ x, y }: Spot) => ({ left: `${(x / 1360) * 100}%`, top: `${(y / 700) * 100}%` });

function Label({ name, note, strong = false }: { name: string; note?: string; strong?: boolean }) {
  return (
    <span className={cn("mt-2 block w-fit rounded-full px-3 py-1 text-[14px] leading-tight font-semibold whitespace-nowrap shadow-[0_10px_20px_-10px_rgb(20_10_50/.6)]", strong ? "bg-[#1a1430] text-white" : "bg-white text-[#1d1533]")}>
      {name}
      {note ? <span className="font-normal"> {note}</span> : null}
    </span>
  );
}

const pinBox = "absolute flex -translate-x-1/2 -translate-y-8 flex-col items-center motion-safe:transition-opacity motion-safe:duration-500";

function PersonPin({ spot, name, note, on, away = false, className }: { spot: Spot; name: string; note?: string; on: boolean; away?: boolean; className?: string }) {
  return (
    <span className={cn(pinBox, className)} style={at(spot)}>
      <Person name={name} className={cn("ring-4 ring-white shadow-[0_18px_30px_-10px_rgb(20_10_50/.7)]", on ? "size-16 text-xl" : "size-12 text-base", away && "grayscale")} />
      <Label name={name} note={note} strong={on} />
    </span>
  );
}

function PlacePin({ spot, tone, icon: Icon = Home, name, note, strong, faded = false }: { spot: Spot; tone: string; icon?: typeof Home; name?: string; note?: string; strong?: boolean; faded?: boolean }) {
  return (
    <span className={cn("absolute flex -translate-x-1/2 -translate-y-19 flex-col items-center motion-safe:transition-opacity motion-safe:duration-500", faded ? "opacity-0" : "opacity-100")} style={at(spot)}>
      <svg viewBox="0 0 74 92" className="h-[4.75rem] w-auto drop-shadow-[0_14px_14px_rgb(20_10_50/.35)]">
        <path d="M37 90S4 60 4 36a33 33 0 0 1 66 0c0 24-33 54-33 54Z" fill={tone} className="motion-safe:transition-[fill] motion-safe:duration-500" />
      </svg>
      <Icon className="absolute top-3.5 size-8 text-white" />
      {name ? <Label name={name} note={note} strong={strong} /> : null}
    </span>
  );
}

/** The map keeps its own proportions whatever the panel's width, so a pin stays on its street. */
function MapLayer({ children }: { children: React.ReactNode }) {
  return (
    <div aria-hidden className="relative h-[22rem] overflow-hidden rounded-[2rem] bg-[#dcd7cb] sm:h-[30rem] sm:rounded-[3rem] md:h-[36rem] lg:h-[47rem]">
      <div className="absolute top-0 left-1/2 aspect-[1360/700] h-full -translate-x-[45.6%] lg:left-[33%]">{children}</div>
    </div>
  );
}

function DispatchMap({ step }: { step: number }) {
  return (
    <MapLayer>
      <TownMap className="absolute inset-0 size-full" route="M399 420V515H595V331H851V226" on={step >= 2} />
      <PersonPin spot={{ x: 420, y: 90 }} name="Jo" note="can’t make it" on={false} away />
      <PersonPin spot={{ x: 540, y: 235 }} name="Luis" note={step < 2 ? "next in line" : undefined} on={false} away={step >= 2} className="max-sm:hidden" />
      <PersonPin spot={{ x: 399, y: 420 }} name="Rosa" note={step === 1 ? "asked first" : step >= 2 ? "said yes" : undefined} on={step >= 1} />
      <PlacePin spot={{ x: 851, y: 226 }} tone={step >= 2 ? "#12805f" : "#ff6b2c"} icon={step >= 2 ? Check : Home} name="9 AM" note={step >= 2 ? "covered" : "nobody yet"} strong />
    </MapLayer>
  );
}

const PLACES = [
  { name: "Cedar Dental", x: 720, y: 232, fits: true },
  { name: "Lakeside Clinic", x: 905, y: 420, fits: true },
  { name: "Oak Offices", x: 498, y: 420, fits: true },
  { name: "Hill Street Law", x: 497, y: 100, fits: false },
  { name: "Main St Gym", x: 723, y: 90, fits: false },
];

function ProspectorMap({ step }: { step: number }) {
  return (
    <MapLayer>
      <TownMap className="absolute inset-0 size-full" />
      {PLACES.map((place, index) => (
        <PlacePin key={place.name} spot={place} tone={!place.fits ? "#8d86a0" : step >= 3 && index === 0 ? "#12805f" : "#4a5fe0"} icon={step >= 3 && index === 0 ? Check : Building2} faded={step > 0 && !place.fits} name={place.fits && (step === 0 || index === 0) ? place.name : undefined} note={index === 0 && step >= 3 ? "wrote back" : undefined} strong={index === 0 && step > 0} />
      ))}
    </MapLayer>
  );
}

function QualityHouse({ step }: { step: number }) {
  const bath = step === 0 ? "plain" : step < 3 ? "missing" : "ok";
  return (
    <div aria-hidden className="rounded-[2rem] bg-[radial-gradient(90%_70%_at_20%_0%,rgb(255_255_255/.8),transparent_60%),linear-gradient(160deg,#93e0ff,#8cc4ff)] px-5 pt-8 pb-16 sm:rounded-[3rem] sm:px-12 sm:pb-24 lg:h-[47rem] lg:pt-14 lg:pr-[27rem] lg:pl-14">
      <OpenHouse className="mx-auto max-w-[38rem]" roof="#1c5fae" frame="#0c2f52" states={{ kitchen: step === 0 ? "plain" : "ok", bath1: bath, bath2: "plain", bed1: "plain", bed2: "plain", bed3: "plain" }} />
      <p className="mt-3 text-center text-lg font-semibold text-[#06263f]">12 Elm St</p>
    </div>
  );
}

const SCENES = { dispatch: DispatchMap, prospector: ProspectorMap, quality: QualityHouse };
const LOOK = {
  dispatch: { fill: "linear-gradient(90deg,#ffd86b,#ff9d3c)", track: "bg-[#f1e6c9]" },
  prospector: { fill: "linear-gradient(90deg,#b9c4ff,#4a5fe0)", track: "bg-[#e3e6fb]" },
  quality: { fill: "linear-gradient(90deg,#93e0ff,#1c66bd)", track: "bg-[#dcebf8]" },
};
export type DragAgent = keyof typeof SCENES;

export function DragTime({ agent, name, preview }: { agent: DragAgent; name: string; preview: DragPreview }) {
  const [step, setStep] = useState(2);
  const Scene = SCENES[agent];
  return (
    <div className="relative" data-drag-time={preview.stops[step].id}>
      <Scene step={step} />
      <div className="relative z-10 mx-2.5 -mt-12 rounded-[1.75rem] bg-white/95 px-2 pt-4 pb-4 shadow-[0_30px_60px_-30px_rgb(20_10_50/.6)] sm:mx-8 sm:px-6 lg:absolute lg:inset-x-8 lg:bottom-8 lg:mx-0 lg:mt-0">
        <BigSlider small label={preview.slider} stops={preview.stops} value={step} onChange={setStep} fill={LOOK[agent].fill} track={LOOK[agent].track} knob="#1a1430" ink="#1d1533" quiet="#554d6d" />
      </div>
      {/* Every moment's card shares one place, so nothing jumps while the slider moves. */}
      <div aria-live="polite" className="mt-3 grid lg:absolute lg:top-8 lg:right-8 lg:mt-0 lg:w-[24rem]">
        {preview.stops.map((stop, index) => (
          <div key={stop.id} data-stop={stop.id} aria-hidden={index !== step} className={cn("col-start-1 row-start-1 self-start rounded-[1.75rem] bg-white p-4 shadow-[0_0_0_1px_rgb(60_35_140/.07),0_30px_60px_-34px_rgb(43_24_102/.55)] sm:p-5", index === step ? "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300" : "invisible")}>
            <div className="mb-3.5 flex items-center justify-between">
              <span className="flex items-center gap-2 text-base font-semibold text-[#1d1533]">
                {/* eslint-disable-next-line @next/next/no-img-element -- a 28px face in a client scene; the file is small and cached */}
                <img src={agentPortrait(agent)} alt="" width={28} height={28} className="size-7 rounded-full" />
                {name}
              </span>
              <span className="rounded-full bg-[#f1ecff] px-3 py-1 text-sm font-semibold text-[#4a21b8]">{stop.time}</span>
            </div>
            <Blocks blocks={stop.card} />
          </div>
        ))}
      </div>
    </div>
  );
}
