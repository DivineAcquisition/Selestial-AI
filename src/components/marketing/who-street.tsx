"use client";

/**
 * The street in "Who Selestial is for" (who-its-for.tsx): a street with one building for each kind of cleaning company.
 * The one you pick lights up, and the agents who would work there come to its windows. Every building's words are in the
 * page's HTML; only the chosen one's show. The drawings are solid shapes in the site's own town (town-art.tsx).
 */
import { useId, useState, type ReactNode } from "react";

import { agentPortrait, type AgentId } from "@/components/app/agent";
import { AgentBust, agentWash } from "@/components/app/agent-panel";
import { cn } from "@/lib/utils";

export type PlaceId = "homes" | "offices" | "rentals";
type Agent = AgentId;
export type Place = { id: PlaceId; label: string; who: string; line: string; jobs: { agent: Agent; name: string; does: string }[] };

const fade = "motion-safe:transition-[fill,opacity] motion-safe:duration-500";

/** A window: dark when the building isn't picked, lit with an agent in it when it is. */
function LitWindow({ x, y, size, agent, on, frame }: { x: number; y: number; size: number; agent: Agent; on: boolean; frame: string }) {
  const clip = useId();
  return (
    <g>
      <rect x={x - 5} y={y - 5} width={size + 10} height={size + 10} rx="9" fill={frame} className={fade} />
      <rect x={x} y={y} width={size} height={size} rx="5" fill={on ? "#fff3c9" : "#d8ccfb"} className={fade} />
      <clipPath id={clip}>
        <rect x={x} y={y} width={size} height={size} rx="5" />
      </clipPath>
      <image href={agentPortrait(agent)} x={x - size * 0.16} y={y - size * 0.1} width={size * 1.32} height={size * 1.32} clipPath={`url(#${clip})`} className={fade} opacity={on ? 1 : 0} />
      <rect x={x - 9} y={y + size + 3} width={size + 18} height="7" rx="3.5" fill={frame} className={fade} />
    </g>
  );
}

function House({ on, agents }: { on: boolean; agents: Agent[] }) {
  const c = on ? { wall: "#8f6cf5", roof: "#3b1a99", trim: "#ffffff", door: "#ffd24a", brick: "#3b1a99", bush: "#35b27d" } : { wall: "#e9e0ff", roof: "#c9b8fb", trim: "#f8f5ff", door: "#cfc2ff", brick: "#c9b8fb", bush: "#d8ccfb" };
  return (
    <>
      <rect x="196" y="50" width="26" height="62" rx="3" fill={c.brick} className={fade} />
      <rect x="191" y="43" width="36" height="13" rx="4" fill={c.roof} className={fade} />
      <rect x="44" y="140" width="212" height="150" rx="4" fill={c.wall} className={fade} />
      <path d="M22 146 139 46a17 17 0 0 1 22 0l117 100a7 7 0 0 1-5 12H27a7 7 0 0 1-5-12Z" fill={c.roof} className={fade} />
      <LitWindow x={128} y={92} size={44} agent={agents[1]} on={on} frame={c.trim} />
      <LitWindow x={64} y={182} size={52} agent={agents[0]} on={on} frame={c.trim} />
      <LitWindow x={184} y={182} size={52} agent={agents[2]} on={on} frame={c.trim} />
      <path d="M130 290v-66a20 20 0 0 1 40 0v66Z" fill={c.door} className={fade} />
      <circle cx="161" cy="262" r="3.4" fill={c.roof} className={fade} />
      <path d="M22 290c-6-24 12-36 24-30 8-14 32-8 32 10 12 2 14 14 10 20Z" fill={c.bush} className={fade} />
      <path d="M214 290c-3-18 12-26 22-20 9-12 30-4 28 10 8 2 9 8 7 10Z" fill={c.bush} className={fade} />
    </>
  );
}

function Office({ on, agents }: { on: boolean; agents: Agent[] }) {
  const c = on ? { wall: "#2f7de0", side: "#174a93", trim: "#ffffff", pane: "#a9d6ff", door: "#ffd24a", sign: "#0f2f63" } : { wall: "#e4e1fd", side: "#cdc5fa", trim: "#f8f5ff", pane: "#d2c9fb", door: "#cfc2ff", sign: "#c4b7fa" };
  const panes = [
    [62, 56],
    [186, 56],
    [62, 128],
    [124, 128],
    [62, 200],
    [186, 200],
  ];
  return (
    <>
      <rect x="112" y="6" width="76" height="26" rx="5" fill={c.side} className={fade} />
      <rect x="38" y="26" width="224" height="264" rx="8" fill={c.wall} className={fade} />
      <rect x="28" y="22" width="244" height="16" rx="6" fill={c.side} className={fade} />
      {panes.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="52" height="52" rx="6" fill={c.pane} className={fade} />
      ))}
      <LitWindow x={124} y={56} size={52} agent={agents[0]} on={on} frame={c.trim} />
      <LitWindow x={186} y={128} size={52} agent={agents[1]} on={on} frame={c.trim} />
      <rect x="112" y="204" width="76" height="86" rx="6" fill={c.sign} className={fade} />
      <LitWindow x={124} y={200} size={52} agent={agents[2]} on={on} frame={c.trim} />
      <rect x="120" y="264" width="27" height="26" rx="2" fill={c.door} className={fade} />
      <rect x="153" y="264" width="27" height="26" rx="2" fill={c.door} className={fade} />
    </>
  );
}

function Rental({ on, agents }: { on: boolean; agents: Agent[] }) {
  const c = on ? { wall: "#ff8a66", side: "#b23c20", trim: "#ffffff", door: "#1f9d74", rail: "#7a2412", plant: "#35b27d", bag: "#ffd24a", bagEdge: "#7a2412", box: "#23104f" } : { wall: "#efe2fb", side: "#d4c2f7", trim: "#f8f5ff", door: "#cfc2ff", rail: "#c9b8fb", plant: "#d8ccfb", bag: "#ddd2fb", bagEdge: "#c4b7fa", box: "#c4b7fa" };
  return (
    <>
      <rect x="54" y="74" width="192" height="216" rx="6" fill={c.wall} className={fade} />
      <path d="M44 66a10 10 0 0 1 10-10h192a10 10 0 0 1 10 10v14a6 6 0 0 1-6 6H50a6 6 0 0 1-6-6Z" fill={c.side} className={fade} />
      <LitWindow x={76} y={104} size={50} agent={agents[0]} on={on} frame={c.trim} />
      <LitWindow x={174} y={104} size={50} agent={agents[1]} on={on} frame={c.trim} />
      {/* The balcony, with its plants. */}
      <path d="M132 170c-3-18 13-23 18-9 5-12 21-8 18 9Z" fill={c.plant} className={fade} />
      <rect x="62" y="170" width="176" height="11" rx="5" fill={c.rail} className={fade} />
      <LitWindow x={76} y={206} size={50} agent={agents[2]} on={on} frame={c.trim} />
      <path d="M160 290v-72a8 8 0 0 1 8-8h44a8 8 0 0 1 8 8v72Z" fill={c.door} className={fade} />
      <circle cx="170" cy="252" r="3.4" fill={c.trim} className={fade} />
      {/* The key box by the door, and the next guest's case. */}
      <rect x="138" y="232" width="15" height="22" rx="4" fill={c.box} className={fade} />
      <circle cx="145.5" cy="240" r="3" fill={c.bag} className={fade} />
      <path d="M240 236v-14a5 5 0 0 1 5-5h14a5 5 0 0 1 5 5v14h-6v-13h-12v13Z" fill={c.bagEdge} className={fade} />
      <rect x="228" y="234" width="48" height="52" rx="8" fill={c.bag} className={fade} />
      <rect x="238" y="234" width="6" height="52" fill={c.bagEdge} className={fade} />
      <rect x="260" y="234" width="6" height="52" fill={c.bagEdge} className={fade} />
    </>
  );
}

const DRAW: Record<PlaceId, (props: { on: boolean; agents: Agent[] }) => ReactNode> = { homes: House, offices: Office, rentals: Rental };

export function WhoStreet({ places }: { places: Place[] }) {
  const [picked, setPicked] = useState<PlaceId>("homes");
  const name = useId();
  return (
    <div>
      <fieldset>
        <legend className="sr-only">What kind of cleaning company are you?</legend>
        <div className="relative grid grid-cols-3 items-end gap-1 sm:gap-8 lg:px-10">
          {/* The road they all stand on. */}
          <span aria-hidden className="absolute inset-x-[-1.25rem] bottom-[3.35rem] h-3 rounded-full bg-[#cfc2ff] sm:inset-x-0 sm:bottom-[4.1rem] sm:h-4" />
          {places.map((place) => {
            const on = place.id === picked;
            const Draw = DRAW[place.id];
            return (
              <label key={place.id} className="group relative block cursor-pointer" data-place={place.id}>
                <input type="radio" name={name} value={place.id} checked={on} onChange={() => setPicked(place.id)} className="peer sr-only" />
                <svg viewBox="14 0 272 294" aria-hidden className={cn("relative block h-auto w-full origin-bottom motion-safe:transition-transform motion-safe:duration-500", on ? "scale-100" : "scale-[.82] group-hover:scale-[.87]")}>
                  <Draw on={on} agents={place.jobs.map((job) => job.agent)} />
                </svg>
                <span className={cn("relative mx-auto mt-5 flex min-h-12 w-fit items-center justify-center rounded-2xl px-3 text-center text-[14px] leading-tight font-semibold peer-focus-visible:outline-3 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-[#6838ef] sm:mt-7 sm:px-6 sm:text-lg", on ? "bg-[#1a1430] text-white" : "bg-[#eee7ff] text-[#38206e] group-hover:bg-[#e2d7ff]")}>{place.label}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div aria-live="polite">
        {places.map((place) => (
          <div key={place.id} hidden={place.id !== picked} data-place-panel={place.id} className="mt-9 sm:mt-12">
            <p className="text-center font-heading text-[1.6rem] leading-tight font-semibold tracking-[-0.03em] text-balance text-strong sm:text-4xl">{place.who}</p>
            <p className="mt-1.5 text-center text-base text-[#4d4862] sm:text-lg">{place.line}</p>
            <ul className="mt-6 grid gap-3 sm:mt-8 sm:gap-5 lg:grid-cols-3">
              {place.jobs.map((job) => (
                <li key={job.agent} className="relative isolate flex min-h-32 items-stretch overflow-hidden rounded-3xl sm:min-h-44 lg:min-h-60 lg:flex-col" style={agentWash(job.agent)}>
                  <div className="min-w-0 flex-1 self-center py-5 ps-5 pe-2 sm:ps-8 lg:self-stretch lg:p-7 lg:pb-0">
                    <p className="text-[15px] font-semibold">{job.name}</p>
                    <p className="mt-0.5 font-heading text-[1.3rem] leading-[1.15] font-semibold tracking-[-0.025em] text-balance sm:text-2xl">{job.does}</p>
                  </div>
                  <AgentBust agent={job.agent} className="h-28 self-end sm:h-40 lg:me-5 lg:h-36" />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
