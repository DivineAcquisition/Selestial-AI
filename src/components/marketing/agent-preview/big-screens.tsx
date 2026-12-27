/**
 * What an agent handles, each on a real-looking screen as big as a card can be. Words: TILES in agent-previews.ts, one for
 * each of the page's capabilities; the capabilities in full are one press away under them.
 */
import type { ReactNode } from "react";

import { Check, Hand, Minus, Plus } from "@/components/icons";
import { TILES, type IconId, type Tile, type Tint } from "@/lib/marketing/agent-previews";
import type { AgentPageId } from "@/lib/marketing/agent-pages";
import { cn } from "@/lib/utils";

import { Person, Room } from "./art";
import { Blocks, PreviewIcon } from "./blocks";

const TINT: Record<Tint, { wash: string; ink: string; deep: string }> = {
  violet: { wash: "linear-gradient(155deg,#e2d8ff,#bfa6ff)", ink: "#23104f", deep: "#5126c7" },
  mint: { wash: "linear-gradient(155deg,#c5f8dd,#86dfc7)", ink: "#063527", deep: "#0c6b52" },
  sky: { wash: "linear-gradient(155deg,#dcebff,#abcffb)", ink: "#0f2f63", deep: "#1c5fae" },
  gold: { wash: "linear-gradient(155deg,#ffedbf,#ffcb84)", ink: "#3a2300", deep: "#8a4b00" },
  rose: { wash: "linear-gradient(155deg,#ffdfe9,#ffb8cf)", ink: "#4a0f24", deep: "#a3265a" },
  peach: { wash: "linear-gradient(155deg,#ffe1cf,#ffb39c)", ink: "#4a1710", deep: "#b23c20" },
};
const plate = "rounded-[1.4rem] bg-white text-[#1d1533]";
const soft = "text-[#554d6d]";

const Badge = ({ icon, ok, words }: { icon: IconId; ok: boolean; words: string }) => (
  <span className={cn("grid size-8 place-items-center rounded-[.7rem] sm:size-11 sm:rounded-2xl", ok ? "bg-[#c9f3df] text-[#0b5c46]" : "bg-[#f1eef6] text-[#827a99]")}>
    <span className="sr-only">
      {words}: {ok ? "yes" : "no"}
    </span>
    <PreviewIcon id={icon} className="size-4.5 sm:size-6" />
  </span>
);

function Body({ tile }: { tile: Tile }): ReactNode {
  const { deep } = TINT[tile.tint];
  switch (tile.kind) {
    case "people":
      return (
        <ul className="grid gap-2.5 sm:gap-3">
          {tile.people.map((person, index) => (
            <li key={person.name} className={cn(plate, "flex items-center gap-3 p-3 sm:gap-4 sm:p-4")} style={index === 0 ? { boxShadow: `0 0 0 4px ${deep}, 0 26px 40px -24px ${deep}` } : undefined}>
              <Person name={person.name} className="size-11 sm:size-14 sm:text-lg" />
              <p className={cn("min-w-0 flex-1 text-[15px] leading-tight sm:text-base", soft)}>
                <strong className="block text-base font-semibold tracking-[-0.02em] text-[#1d1533] sm:text-xl">{person.name}</strong>
                {person.note}
              </p>
              <span className="grid grid-cols-2 gap-1 sm:flex sm:gap-2">
                {person.traits.map((trait) => (
                  <Badge key={trait.words} {...trait} />
                ))}
              </span>
            </li>
          ))}
        </ul>
      );
    case "answers":
      return (
        <ul className="grid gap-2.5 sm:gap-3">
          {tile.rows.map((row) => (
            <li key={row.ask} className={cn(plate, "p-3.5 sm:p-4")}>
              <p className="flex items-center gap-3 text-base leading-snug">
                <Person name={row.from} className="size-9 text-xs" />
                <span>
                  <span className="sr-only">{row.from}: </span>
                  {row.ask}
                </span>
              </p>
              <p className="mt-2 ms-12 w-fit rounded-2xl rounded-tl-md px-3.5 py-2 text-base leading-snug font-semibold text-white" style={{ background: deep }}>
                {row.answer}
              </p>
            </li>
          ))}
        </ul>
      );
    case "chat":
      return <Blocks blocks={tile.blocks} />;
    case "bill":
      return (
        <div className={cn(plate, "p-5 sm:p-6")}>
          <dl className="grid gap-2 text-base sm:text-lg">
            {tile.lines.map((line) => (
              <div key={line.label} className="flex justify-between gap-3">
                <dt className={soft}>{line.label}</dt>
                <dd className="font-semibold tabular-nums">{line.amount}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 font-heading text-[4rem] leading-none font-bold tracking-[-0.06em] sm:text-[4.75rem]">{tile.total}</p>
        </div>
      );
    case "slots":
      return (
        <>
          <div className="grid grid-cols-3 gap-2 text-center text-base font-semibold sm:gap-2.5">
            {tile.days.map((day) => (
              <span key={day} className="text-[15px]">
                {day}
              </span>
            ))}
            {tile.slots.flat().map((slot, index) => {
              const mark = slot[0];
              const words = slot.replace(/^[*-]/, "");
              return (
                <span key={index} className={cn("rounded-2xl py-3.5 sm:text-lg", mark === "*" ? "text-white" : mark === "-" ? "bg-white/40 line-through opacity-70" : mark === "?" ? "bg-[#ffc861] text-[#3a2300] ring-4 ring-white" : "bg-white text-[#1d1533]")} style={mark === "*" ? { background: deep } : undefined}>
                  {mark === "?" ? "Gap" : words}
                </span>
              );
            })}
          </div>
          <p className={cn(plate, "mt-3 flex items-center gap-3 p-3 text-base leading-tight font-semibold")}>
            <Person name={tile.who} className="size-9 text-xs" />
            {tile.note}
          </p>
        </>
      );
    case "paper":
      return (
        <div className="-rotate-[1.4deg] rounded-2xl bg-white p-5 text-[#1d1533] shadow-[0_30px_50px_-30px_rgb(60_30_0/.7)] sm:p-6">
          <p className={cn("text-base font-semibold", soft)}>{tile.over}</p>
          <p className="mt-1 font-heading text-[2.6rem] leading-none font-bold tracking-[-0.05em] sm:text-[3rem]">{tile.big}</p>
          <p className="mt-2 text-base">{tile.under}</p>
          <p className="mt-4 flex flex-wrap gap-2 text-base font-semibold">
            <span className="rounded-2xl px-5 py-3 text-white" style={{ background: deep }}>
              {tile.buttons[0]}
            </span>
            <span className="rounded-2xl px-5 py-3 ring-1 ring-[#ddd6f0]">{tile.buttons[1]}</span>
          </p>
        </div>
      );
    case "checks":
      return (
        <ul className="grid gap-2.5">
          {tile.items.map((item) => {
            const Icon = item.state === "done" ? Check : item.state === "yours" ? Hand : Plus;
            return (
              <li key={item.label} className={cn("flex items-center gap-3 rounded-[1.25rem] p-3 text-base leading-tight font-semibold sm:text-[17px]", item.state === "yours" ? "bg-[#1a1430] text-white" : item.state === "off" ? "bg-white/45" : "bg-white text-[#1d1533]")}>
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", item.state === "done" ? "bg-[#12805f] text-white" : item.state === "yours" ? "bg-[#ffc861] text-[#1a1430]" : "bg-white")}>
                  <Icon className="size-4.5" aria-hidden />
                </span>
                {item.label}
              </li>
            );
          })}
        </ul>
      );
    case "stages":
      return (
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          {tile.stages.map((stage, index) => (
            <div key={stage.name} className="rounded-[1.4rem] bg-white/50 p-2 sm:p-3">
              <p className="px-1 pb-2 text-[15px] font-semibold sm:text-lg">{stage.name}</p>
              <ul className="grid gap-2">
                {stage.people.map((name) => (
                  <li key={name} className={cn("flex flex-col items-center gap-1.5 rounded-2xl p-2 text-[15px] font-semibold sm:flex-row sm:gap-3 sm:p-3 sm:text-lg", index === 2 ? "text-white" : "bg-white text-[#1d1533]")} style={index === 2 ? { background: deep } : undefined}>
                    <Person name={name} className="size-9 text-sm" />
                    {name}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      );
    case "live":
      return (
        <ul className="grid gap-2.5 sm:gap-3">
          {tile.jobs.map((job, index) => (
            <li key={job.who} className={cn(plate, "flex items-center gap-3 p-3 sm:gap-4 sm:p-4")}>
              <Room id={(["kitchen", "living", "bath"] as const)[index]} className="h-16 w-20 rounded-2xl sm:h-[4.5rem] sm:w-32" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap justify-between gap-x-3 text-base leading-tight font-semibold sm:text-xl">
                  {job.place} <span className={cn("text-[15px] font-normal sm:text-base", soft)}>{job.who}</span>
                </p>
                <span aria-hidden className="mt-2 block h-3 overflow-hidden rounded-full bg-[#ece8f5]">
                  <span className="block h-full rounded-full" style={{ width: `${job.at}%`, background: job.at === 100 ? "#12805f" : deep }} />
                </span>
                <p className="mt-1.5 text-[15px] leading-tight">{job.words}</p>
              </div>
            </li>
          ))}
        </ul>
      );
    case "photos":
      return (
        <ul className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {tile.photos.map((photo) => (
            <li key={photo.label} className="relative overflow-hidden rounded-[1.4rem] bg-white">
              <Room id={photo.room} className={cn("h-24 w-full sm:h-32", photo.state === "missing" && "opacity-25 grayscale")} />
              <p className="flex items-center justify-between gap-2 px-3 py-2.5 text-[15px] leading-tight font-semibold text-[#1d1533] sm:text-base">
                {photo.label}
                <span className={cn("grid size-6 shrink-0 place-items-center rounded-full", photo.state === "ok" ? "bg-[#12805f] text-white" : "bg-[#ffc861]")}>{photo.state === "ok" ? <Check className="size-4" aria-hidden /> : <Minus className="size-4" aria-hidden />}</span>
              </p>
            </li>
          ))}
        </ul>
      );
    case "fix":
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {[tile.before, tile.after].map((words, index) => (
              <figure key={words} className="relative overflow-hidden rounded-[1.4rem] bg-white">
                <Room id="bath" className={cn("h-32 w-full sm:h-44", index === 0 && "opacity-60 brightness-75 sepia")} />
                <figcaption className="flex items-center gap-2.5 p-3.5 text-base leading-tight font-semibold text-[#1d1533] sm:text-lg">
                  <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", index ? "bg-[#12805f] text-white" : "bg-[#ffc861]")}>{index ? <Check className="size-4.5" aria-hidden /> : <Minus className="size-4.5" aria-hidden />}</span>
                  {words}
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="mt-3 text-base font-semibold sm:text-lg">{tile.words}</p>
        </>
      );
    case "plan":
      return (
        <>
          <div className="grid grid-cols-3 gap-2.5 text-center">
            {tile.visits.map((visit) => (
              <span key={visit.date} className={cn("rounded-[1.4rem] py-4 text-base font-semibold", visit.off ? "bg-white/45" : "bg-white text-[#1d1533]")}>
                {visit.day}
                <span className="block font-heading text-[2.6rem] leading-none font-bold tracking-[-0.05em]">{visit.date}</span>
                <span className="text-sm">{visit.off ? "Skipped" : "On"}</span>
              </span>
            ))}
          </div>
          <p className="mt-3 text-base leading-snug font-medium">{tile.words}</p>
        </>
      );
    case "levels":
      return (
        <ul className="grid gap-2.5 sm:gap-3">
          {tile.rows.map((row) => (
            <li key={row.does} className={cn(plate, "flex flex-wrap items-center justify-between gap-2 p-4 text-base font-semibold sm:p-5 sm:text-xl")}>
              {row.does}
              <span className={cn("rounded-full px-3.5 py-1.5 text-[15px] sm:text-base", row.level === "Never" ? "bg-[#1a1430] text-white" : row.level === "Ask me first" ? "bg-[#fff0c9] text-[#5a3800]" : "bg-[#d8f6e8] text-[#0b4a37]")}>{row.level}</span>
            </li>
          ))}
        </ul>
      );
    case "ad":
      return (
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-6">
          <div className="overflow-hidden rounded-[1.4rem] bg-white text-[#1d1533] shadow-[0_30px_50px_-34px_rgb(74_23_16/.9)]">
            <Room id="living" className="h-32 w-full" />
            <div className="p-4">
              <p className="font-heading text-2xl font-semibold tracking-[-0.03em]">{tile.headline}</p>
              <p className={cn("mt-1 text-base leading-snug", soft)}>{tile.words}</p>
              <span className="mt-3 inline-block rounded-xl px-4 py-2.5 text-base font-semibold text-white" style={{ background: deep }}>
                {tile.button}
              </span>
            </div>
          </div>
          <dl className="grid content-center gap-3 text-base sm:gap-4 sm:text-lg">
            <div>
              <dt className="text-[15px] font-medium">Where</dt>
              <dd className="leading-snug font-semibold">{tile.place}</dd>
            </div>
            {tile.facts.map((fact) => (
              <div key={fact.label}>
                <dt className="text-[15px] font-medium">{fact.label}</dt>
                <dd className="leading-snug font-semibold">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case "numbers":
      return (
        <>
          <dl className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${tile.numbers.length}, minmax(0, 1fr))` }}>
            {tile.numbers.map((number, index) => (
              <div key={number.label} className={cn("flex flex-col-reverse rounded-[1.4rem] px-4 py-5 sm:p-6", index === tile.numbers.length - 1 ? "text-white" : "bg-white text-[#1d1533]")} style={index === tile.numbers.length - 1 ? { background: deep } : undefined}>
                <dt className="text-base font-medium sm:text-lg">{number.label}</dt>
                <dd className="font-heading text-[3.75rem] leading-none font-bold tracking-[-0.06em] sm:text-[5rem]">{number.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-base font-medium">{tile.words}</p>
        </>
      );
    case "places":
      return (
        <ul className="grid gap-2.5 sm:gap-3">
          {tile.places.map((place) => (
            <li key={place.name} className={cn("flex items-center gap-3 rounded-[1.4rem] p-3.5 sm:gap-4 sm:p-4", place.ok ? "bg-white text-[#1d1533]" : "bg-white/50")}>
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl text-white sm:size-14" style={{ background: place.ok ? deep : "#8d86a0" }}>
                <PreviewIcon id={place.ok ? "building" : "lock"} className="size-6 sm:size-7" />
              </span>
              <p className="min-w-0 flex-1 text-[15px] leading-tight sm:text-base">
                <strong className="block text-base font-semibold tracking-[-0.02em] sm:text-xl">{place.name}</strong>
                {place.note}
              </p>
              <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-[#f1ecff] px-3 py-1.5 text-[15px] font-semibold text-[#4a21b8] sm:flex">
                <PreviewIcon id="globe" className="size-4.5" />
                {place.from}
              </span>
            </li>
          ))}
        </ul>
      );
  }
}

/** Wide, narrow, narrow, wide; a fifth makes the second row three. */
const SPANS: Record<number, string[]> = { 4: ["lg:col-span-4", "lg:col-span-2", "lg:col-span-2", "lg:col-span-4"], 5: ["lg:col-span-4", "lg:col-span-2", "lg:col-span-2", "lg:col-span-2", "lg:col-span-2"] };

export function BigScreens({ agent }: { agent: AgentPageId }) {
  const tiles = TILES[agent];
  return (
    <ul className="grid gap-3 sm:gap-5 md:grid-cols-2 lg:grid-cols-6" data-big-screens>
      {tiles.map((tile, index) => (
        <li key={tile.title} className={cn("flex flex-col overflow-hidden rounded-[2rem] p-5 sm:rounded-[2.5rem] sm:p-8", SPANS[tiles.length]?.[index], tiles.length === 5 && index === 0 && "md:col-span-2")} style={{ background: TINT[tile.tint].wash, color: TINT[tile.tint].ink }}>
          <h3 className="mb-4 font-heading text-[1.5rem] leading-[1.08] font-semibold tracking-[-0.035em] text-balance sm:mb-6 sm:text-[1.8rem]">{tile.title}</h3>
          <div className="my-auto">
            <Body tile={tile} />
          </div>
        </li>
      ))}
    </ul>
  );
}
