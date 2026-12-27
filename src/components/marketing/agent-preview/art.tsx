/**
 * What the agent pages' previews are drawn with (docs/website/06-agent-previews.md): rooms, a house cut open, a
 * neighbourhood from above, people who aren't agents, and a phone. Solid shapes in fixed colors, all decorative.
 */
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type RoomId = "kitchen" | "bath" | "bed" | "living";

const ROOMS: Record<RoomId, ReactNode> = {
  kitchen: (
    <>
      <path fill="#fff0c2" d="M0 0h154v80H0z" />
      <path fill="#e4bd62" d="M0 70h154v10H0z" />
      <rect x="10" y="12" width="30" height="58" rx="5" fill="#fff" />
      <path fill="#d9e3ea" d="M10 32h30v3H10z" />
      <rect x="44" y="40" width="102" height="30" rx="3" fill="#ff9d5c" />
      <rect x="42" y="35" width="106" height="7" rx="3" fill="#5b3210" />
      <rect x="82" y="44" width="30" height="24" rx="3" fill="#3d4d5c" />
      <rect x="86" y="51" width="22" height="13" rx="2" fill="#ffd24a" />
      <path d="M82 0h30l6 16H76Z" fill="#b9c6d1" />
      <rect x="52" y="22" width="16" height="13" rx="3" fill="#4fbf97" />
      <circle cx="130" cy="29" r="6" fill="#e5484d" />
    </>
  ),
  bath: (
    <>
      <path fill="#bfeaf5" d="M0 0h154v80H0z" />
      <path fill="#8fd0e4" d="M0 66h154v14H0z" />
      <path d="M12 38h72v14a18 18 0 0 1-18 18H30a18 18 0 0 1-18-18Z" fill="#fff" />
      <rect x="8" y="33" width="80" height="8" rx="4" fill="#fff" />
      <path d="M20 33V19a7 7 0 0 1 14 0v3h-6v-3a1 1 0 0 0-2 0v14Z" fill="#6d8ba0" />
      <circle cx="120" cy="24" r="14" fill="#f4fdff" />
      <path d="M106 50h30v8a10 10 0 0 1-10 10h-10a10 10 0 0 1-10-10Z" fill="#fff" />
    </>
  ),
  bed: (
    <>
      <path fill="#ffd9ec" d="M0 0h154v80H0z" />
      <path fill="#d79aba" d="M0 70h154v10H0z" />
      <rect x="18" y="28" width="10" height="44" rx="4" fill="#8a4a6c" />
      <rect x="24" y="48" width="92" height="22" rx="7" fill="#fff" />
      <rect x="50" y="46" width="66" height="24" rx="7" fill="#ff8fc4" />
      <rect x="29" y="40" width="26" height="13" rx="6" fill="#fff" />
      <rect x="128" y="52" width="16" height="18" rx="3" fill="#8a4a6c" />
      <path d="M128 52l3-14h10l3 14Z" fill="#ffd24a" />
    </>
  ),
  living: (
    <>
      <path fill="#d9f5e5" d="M0 0h154v80H0z" />
      <path fill="#86c9a6" d="M0 70h154v10H0z" />
      <rect x="26" y="40" width="100" height="28" rx="9" fill="#3aa87b" />
      <rect x="36" y="24" width="80" height="26" rx="8" fill="#4fbf97" />
      <rect x="44" y="33" width="20" height="17" rx="5" fill="#ffd24a" />
    </>
  ),
};

export function Room({ id, className }: { id: RoomId; className?: string }) {
  return (
    <svg viewBox="0 0 154 80" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false" className={cn("block", className)}>
      {ROOMS[id]}
    </svg>
  );
}

/** The part of each room that fits a squarer cell. */
const CROP: Record<RoomId, string> = { bed: "14 0 106 80", bath: "2 0 94 80", kitchen: "0 0 154 80", living: "22 0 110 80" };
const CELLS: { key: string; room: RoomId; x: number; y: number; w: number; h: number }[] = [
  { key: "bed1", room: "bed", x: 52, y: 200, w: 172, h: 138 },
  { key: "bed2", room: "bed", x: 234, y: 200, w: 172, h: 138 },
  { key: "bed3", room: "bed", x: 416, y: 200, w: 172, h: 138 },
  { key: "bath1", room: "bath", x: 52, y: 348, w: 140, h: 140 },
  { key: "bath2", room: "bath", x: 202, y: 348, w: 140, h: 140 },
  { key: "kitchen", room: "kitchen", x: 352, y: 348, w: 236, h: 140 },
];
export type CellState = "plain" | "ok" | "missing" | "dark";

/** A three-bedroom, two-bath house, cut open. A cell can carry a price or say how its photo stands. */
export function OpenHouse({ tags = {}, states = {}, className, roof = "#5a2bdc", frame = "#23104f" }: { tags?: Record<string, string>; states?: Record<string, CellState>; className?: string; roof?: string; frame?: string }) {
  return (
    <svg viewBox="0 0 640 520" aria-hidden focusable="false" className={cn("block h-auto w-full", className)}>
      <rect x="500" y="20" width="46" height="110" rx="6" fill={frame} />
      <path d="M14 168 306 14a30 30 0 0 1 28 0l292 154a12 12 0 0 1-6 22H20a12 12 0 0 1-6-22Z" fill={roof} />
      <path d="M320 62l54 62H266Z" fill="#ffd24a" />
      <rect x="40" y="188" width="560" height="312" rx="10" fill={frame} />
      {CELLS.map(({ key, room, x, y, w, h }) => {
        const state = states[key] ?? "plain";
        return (
          <g key={key} transform={`translate(${x} ${y})`}>
            <svg width={w} height={h} viewBox={CROP[room]} preserveAspectRatio="xMidYMid slice">
              {ROOMS[room]}
            </svg>
            <rect width={w} height={h} fill={frame} className="motion-safe:transition-opacity motion-safe:duration-500" opacity={state === "dark" || state === "missing" ? 0.72 : 0} />
            {tags[key] ? (
              <>
                <rect x={w - 66} y="9" width="57" height="29" rx="14.5" fill={frame} />
                <text x={w - 37.5} y="29" textAnchor="middle" fontSize="16" fontWeight="700" fill="#fff">
                  {tags[key]}
                </text>
              </>
            ) : null}
            {state === "ok" ? (
              <g>
                <circle cx={w - 30} cy="30" r="20" fill="#12936b" stroke="#fff" strokeWidth="4" />
                <path d={`M${w - 39} 30l7 7 12-13`} fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            ) : null}
            {state === "missing" ? (
              <g transform={`translate(${w / 2} ${h / 2})`}>
                <rect x="-31" y="-20" width="62" height="44" rx="10" fill="#ffc861" />
                <path d="M-13-20l5-9H8l5 9Z" fill="#ffc861" />
                <circle cy="2" r="12" fill="#23104f" />
                <circle cy="2" r="5" fill="#ffc861" />
              </g>
            ) : null}
          </g>
        );
      })}
      <rect y="498" width="640" height="22" rx="11" fill="#7bcf9e" />
    </svg>
  );
}

const BLOCKS = [[0, 0, 150, 120], [176, 0, 210, 120], [412, 0, 170, 120], [608, 0, 230, 120], [864, 0, 150, 120], [0, 146, 150, 170], [176, 146, 210, 170], [412, 146, 170, 170], [608, 146, 230, 170], [864, 146, 150, 170], [0, 342, 150, 160], [176, 342, 210, 160], [412, 342, 170, 160], [864, 342, 150, 160], [0, 528, 150, 180], [176, 528, 210, 180], [412, 528, 170, 180], [608, 528, 230, 180], [864, 528, 150, 180]] as const;
const HOUSES = [["#f7cdb9", "#e58f6b"], ["#cfdcf6", "#8fabe6"], ["#f5e3ae", "#dcb552"], ["#d9edcc", "#96c882"], ["#e6d8fb", "#b395ef"]] as const;
const round = (value: number) => Math.round(value * 10) / 10;

/** The town from above, 1360 by 700. `route` is a street path drawn in violet once `on`. */
export function TownMap({ route, on = false, className }: { route?: string; on?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 1360 700" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false" className={cn("block", className)}>
      <path fill="#dcd7cb" d="M0 0h1360v700H0z" />
      {BLOCKS.map(([x, y, w, h]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="16" fill="#fbf9f3" />
      ))}
      {BLOCKS.flatMap(([x, y, w, h], b) => {
        const across = Math.floor((w - 14) / 62);
        const down = h > 140 ? 2 : 1;
        const gap = (w - across * 50) / (across + 1);
        return Array.from({ length: across * down }, (_, q) => {
          const row = Math.floor(q / across);
          const [wall, roof] = HOUSES[(b * 2 + q * 3) % 5];
          const left = round(x + gap + (q % across) * (50 + gap));
          const top = round(y + ((h - down * 50) / (down + 1)) * (row + 1) + row * 50);
          return (b * 5 + q) % 7 === 3 ? (
            <g key={`${b}-${q}`}>
              <circle cx={left + 25} cy={top + 26} r="21" fill="#8fd07d" />
              <circle cx={left + 18} cy={top + 19} r="10" fill="#a9de99" />
            </g>
          ) : (
            <g key={`${b}-${q}`}>
              <rect x={left} y={top} width="50" height="50" rx="7" fill={wall} />
              <path d={`M${left} ${round(top + 7)}a7 7 0 0 1 7-7h36a7 7 0 0 1 7 7v18h-50Z`} fill={roof} />
            </g>
          );
        });
      })}
      <rect x="608" y="342" width="230" height="160" rx="16" fill="#bfe3a4" />
      {[[650, 390], [700, 440], [760, 392], [800, 450]].map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r="22" fill="#7cc36a" />
          <circle cx={x - 7} cy={y - 7} r="11" fill="#93d481" />
        </g>
      ))}
      <path d="M1060 0h300v700h-190c-40-120 30-210-24-350-34-90-100-170-86-350Z" fill="#a9d8f5" />
      <path d="M1120 0h240v700h-140c-30-130 30-230-20-370-30-90-90-190-80-330Z" fill="#bfe4fa" />
      {route ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" className="motion-safe:transition-opacity motion-safe:duration-500" opacity={on ? 1 : 0}>
          <path d={route} stroke="#fff" strokeWidth="26" />
          <path d={route} stroke="#6838ef" strokeWidth="15" />
        </g>
      ) : null}
    </svg>
  );
}

const TONES = ["linear-gradient(145deg,#ffe1b8,#f9b678)", "linear-gradient(145deg,#d8d0ff,#a694fb)", "linear-gradient(145deg,#bff0dc,#79d3b4)", "linear-gradient(145deg,#ffd0dd,#f69bb6)", "linear-gradient(145deg,#c9e6ff,#8cc2f7)"];
const INKS = ["#7a4310", "#3a2391", "#0d5b45", "#8a2046", "#144d86"];

/** Someone who isn't an agent: their initials, in the same tone every time. */
export function Person({ name, className, style }: { name: string; className?: string; style?: React.CSSProperties }) {
  const tone = Array.from(name).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 5;
  const initials = name.split(" ").map((word) => word[0]).join("").slice(0, 2).toUpperCase();
  return (
    <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold", className)} style={{ background: TONES[tone], color: INKS[tone], ...style }}>
      {initials}
    </span>
  );
}

/** A phone seen from the front. Its screen is as tall as `className` makes it. */
export function Handset({ children, time, className, screen = "bg-white", ink = "#1d1533" }: { children: ReactNode; time: string; className?: string; screen?: string; ink?: string }) {
  return (
    <div className={cn("rounded-[3rem] bg-[linear-gradient(135deg,#d9d4e6,#8f89a3_18%,#4a4560_50%,#8f89a3_82%,#e6e2f0)] p-[3px] shadow-[0_50px_90px_-34px_rgb(43_24_102/.55),0_18px_36px_-20px_rgb(43_24_102/.4)]", className)}>
      <div className="h-full rounded-[2.85rem] bg-[#0e0b18] p-[10px]">
        <div className={cn("relative h-full overflow-hidden rounded-[2.25rem]", screen)} style={{ color: ink }}>
          <div aria-hidden className="absolute inset-x-0 top-0 z-10 flex h-12 items-center justify-between px-7 text-[15px] font-bold">
            <span>{time}</span>
            <span className="absolute top-2.5 left-1/2 h-7 w-24 -translate-x-1/2 rounded-full bg-[#0e0b18]" />
            <span className="flex items-end gap-[3px]">
              {[4, 7, 9, 12].map((height) => (
                <i key={height} className="w-[3px] rounded-sm bg-current" style={{ height }} />
              ))}
            </span>
          </div>
          <div className="h-full pt-14">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** One text message. `mine` is the phone's owner. */
export function Text({ mine = false, children, className }: { mine?: boolean; children: ReactNode; className?: string }) {
  return <p className={cn("w-fit max-w-[86%] rounded-[1.35rem] px-4 py-2.5 text-[16px] leading-[1.35]", mine ? "ms-auto rounded-br-md bg-[#1f6fd6] text-white" : "rounded-bl-md bg-[#ece9f4] text-[#1d1533]", className)}>{children}</p>;
}
