"use client";

/**
 * Chat's own drawings (docs/design-system/06-threads.md): the team around the Selestial mark on a new conversation, and the
 * ribbon behind the face of whoever a conversation is with. They say who belongs here and who this is. Neither moves, and
 * neither ever stands for progress or a handoff; the names and words beside them carry everything they show.
 */
import { useId } from "react";

import { Face, hueOf, nameOf, VIOLET, type Who } from "@/components/app/chat/hub/recipients";
import { SELESTIAL, type Recipient } from "@/lib/app/chat/links";
import { cn } from "@/lib/utils";

const WIDTH = 1000;
const HEIGHT = 300;
const MARK = { x: 500, y: 236 };

/** Where each face sits: evenly spaced, close together when there are few, lowest at the ends. */
export function arcPlaces(count: number): { x: number; y: number }[] {
  const gap = count > 1 ? Math.min(150, 880 / (count - 1)) : 0;
  return Array.from({ length: count }, (_, index) => {
    const x = 500 + (index - (count - 1) / 2) * gap;
    return { x, y: 40 + ((x - 500) / 440) ** 2 * 52 };
  });
}

/** The people this person can write to, each on a line of their own to the mark. Choosing one addresses the message. */
export function TeamArc({ team, who, onPick }: { team: Who[]; who: Recipient; onPick: (who: Recipient) => void }) {
  const places = arcPlaces(team.length);
  return (
    <div className="chat-arc relative mx-auto w-full max-w-[47.5rem]" style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden focusable="false" className="absolute inset-0 size-full overflow-visible">
        {team.map((person, index) => {
          const { x, y } = places[index];
          const from = y + 66;
          return <path key={person.id} d={`M${x} ${from}C${x} ${from + 58} ${MARK.x + (x - MARK.x) * 0.16} ${MARK.y - 74} ${MARK.x} ${MARK.y}`} fill="none" stroke={hueOf(person.id)} strokeWidth={person.id === who ? 3 : 1.75} strokeLinecap="round" opacity={who === SELESTIAL || person.id === who ? 1 : 0.4} />;
        })}
      </svg>
      <ul aria-label="Message an agent">
        {team.map((person, index) => (
          <li key={person.id} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${places[index].x / 10}%`, top: `${((places[index].y + 12) / HEIGHT) * 100}%` }}>
            <button type="button" aria-pressed={person.id === who} title={person.about} onClick={() => onPick(person.id === who ? SELESTIAL : person.id)} className={cn("group flex w-[5.25rem] flex-col items-center gap-1 rounded-xl py-1.5 focus-visible:outline-2 focus-visible:outline-brand-500", person.id === who ? "glass-lens" : "hover:bg-state-hover")}>
              <Face who={person.id} size="lg" />
              <span className={cn("text-xs font-medium", person.id === who ? "text-state-selected-ink" : "text-strong")}>{person.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <span className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: "50%", top: `${(MARK.y / HEIGHT) * 100}%` }}>
        <Face who={SELESTIAL} size="xl" className="size-16 shadow-[0_0_0_3px_var(--glass-solid),0_14px_28px_-14px_rgb(81_38_199/0.55)]" />
      </span>
    </div>
  );
}

/** The team by name, where there is no room for the arc. */
export function TeamList({ team, who, onPick }: { team: Who[]; who: Recipient; onPick: (who: Recipient) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-2" aria-label="Message an agent">
      {team.map((person) => (
        <li key={person.id}>
          <button type="button" aria-pressed={person.id === who} onClick={() => onPick(person.id === who ? SELESTIAL : person.id)} className={cn("flex min-h-12 w-full items-center gap-2.5 rounded-xl border px-2.5 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500", person.id === who ? "glass-lens border-transparent text-state-selected-ink" : "border-(--glass-line) bg-card text-strong")}>
            <Face who={person.id} size="sm" />
            <span className="min-w-0 truncate">{person.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Fine strands from Selestial's violet to the agent's own colour, passing behind a face in a white rim. */
export function Identity({ who, small, children }: { who: Recipient; small?: boolean; children?: React.ReactNode }) {
  const id = useId();
  const hue = hueOf(who);
  return (
    <header className={cn("chat-identity relative flex flex-col items-center text-center", small ? "pt-4 pb-1" : "pt-7 pb-2")} data-identity={who}>
      <svg viewBox="0 0 800 120" preserveAspectRatio="none" aria-hidden focusable="false" className={cn("pointer-events-none absolute inset-x-0 w-full", small ? "top-1 h-20" : "top-4 h-28")}>
        <defs>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="800" y2="0">
            <stop offset="0" stopColor={VIOLET} stopOpacity="0" />
            <stop offset=".18" stopColor={VIOLET} />
            <stop offset=".46" stopColor={VIOLET} />
            <stop offset=".78" stopColor={hue} />
            <stop offset="1" stopColor={hue} stopOpacity="0" />
          </linearGradient>
        </defs>
        {Array.from({ length: 7 }, (_, strand) => {
          const spread = (strand - 3) * 4.5;
          return <path key={strand} d={`M0 ${84 + spread}C180 ${96 - spread} 270 ${26 + spread * 1.6} 400 ${58 + spread * 0.5}S640 ${104 - spread} 800 ${34 + spread}`} fill="none" stroke={`url(#${id})`} strokeWidth={strand === 3 ? 2 : 1} opacity={strand === 3 ? 0.95 : 0.42 - Math.abs(strand - 3) * 0.07} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      <span className="chat-portrait relative" style={{ "--chat-hue": hue } as React.CSSProperties}>
        <Face who={who} size={small ? "lg" : "xl"} />
      </span>
      <p className="relative mt-2.5 text-sm font-semibold text-strong">{nameOf(who)}</p>
      {children}
    </header>
  );
}
