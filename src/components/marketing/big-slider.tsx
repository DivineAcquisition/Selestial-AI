"use client";

/**
 * A slider with named stops, big enough for a thumb. The input is the browser's own range, so a finger, a mouse and the
 * arrow keys all move it, and the stop is read out; the track and the knob are drawings over it. Each stop sits in the
 * middle of its share of the track, under its name.
 */
import { useId } from "react";

import { cn } from "@/lib/utils";

export type SliderStop = { id: string; name: string; note?: string };

export function BigSlider({ label, stops, value, onChange, fill, knob, track = "bg-white/70", ink, quiet, small = false }: { label: string; stops: readonly SliderStop[]; value: number; onChange: (value: number) => void; /** The filled part's gradient. */ fill: string; /** The knob's ring. */ knob: string; track?: string; ink: string; quiet: string; small?: boolean }) {
  const id = useId();
  const share = 100 / stops.length;
  const at = `${share * (value + 0.5)}%`;
  const thumb = small
    ? "[&::-moz-range-thumb]:size-12 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-transparent [&::-webkit-slider-runnable-track]:h-full [&::-webkit-slider-thumb]:size-12 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:bg-transparent"
    : "[&::-moz-range-thumb]:size-12 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-transparent sm:[&::-moz-range-thumb]:size-[4.75rem] [&::-webkit-slider-runnable-track]:h-full [&::-webkit-slider-thumb]:size-12 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:bg-transparent sm:[&::-webkit-slider-thumb]:size-[4.75rem]";
  return (
    <div>
      <p id={id} className="sr-only">
        {label}
      </p>
      <div className={cn("relative h-12", !small && "sm:h-[4.75rem]")} style={{ "--share": `${share / 2}%`, "--rest": `${100 - share}%` } as React.CSSProperties}>
        <div aria-hidden className={cn("absolute inset-x-0 top-1/2 h-5 -translate-y-1/2 overflow-hidden rounded-full shadow-[inset_0_2px_5px_rgb(35_16_79/.18)]", !small && "sm:h-7", track)}>
          <span className="block h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300" style={{ width: at, background: fill }} />
        </div>
        {/* The input lies under the drawn knob. It is inset so its ends are the first and last stops. */}
        <input
          type="range"
          min={0}
          max={stops.length - 1}
          step={1}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-labelledby={id}
          aria-valuetext={[stops[value].name, stops[value].note].filter(Boolean).join(". ")}
          className={cn("peer absolute inset-y-0 left-[calc(var(--share)-1.5rem)] m-0 w-[calc(var(--rest)+3rem)] cursor-grab appearance-none rounded-full bg-transparent outline-none active:cursor-grabbing", !small && "sm:left-[calc(var(--share)-2.375rem)] sm:w-[calc(var(--rest)+4.75rem)]", thumb)}
        />
        <span
          aria-hidden
          className={cn("pointer-events-none absolute top-1/2 size-12 -translate-1/2 rounded-full border-[6px] bg-white shadow-[0_18px_30px_-10px_rgb(35_16_79/.6)] outline-[#1a1430] peer-focus-visible:outline-4 peer-focus-visible:outline-offset-3 motion-safe:transition-[left] motion-safe:duration-300", !small && "sm:size-[4.75rem] sm:border-[9px]")}
          style={{ left: at, borderColor: knob }}
        />
      </div>
      <ul className={cn("mt-2.5 grid", !small && "sm:mt-4")} style={{ gridTemplateColumns: `repeat(${stops.length}, minmax(0, 1fr))` }}>
        {stops.map((stop, index) => (
          <li key={stop.id} onClick={() => onChange(index)} className="cursor-pointer px-0.5 text-center" style={{ color: index === value ? ink : quiet }}>
            <span className={cn("block text-[14px] leading-[1.15] tracking-[-0.02em]", small ? "sm:text-lg" : "sm:text-xl lg:text-2xl", index === value ? "font-bold" : "font-medium")}>{stop.name}</span>
            {stop.note ? <span className={cn("mt-1 text-base", small ? "hidden" : "hidden md:block")}>{stop.note}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
