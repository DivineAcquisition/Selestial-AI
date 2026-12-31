"use client";

/**
 * Home's header, all day: an arc with the team on it. On a morning after the agents worked it is the night, up to the
 * sunrise (convex/overview.ts night); later, what each agent last did today; and when nothing has happened yet, the
 * team itself, with nothing claimed about them. What an agent did is only ever one of the company's own events. The
 * faces stand in order, not to the minute; each line says its own time.
 */
import { AGENT_NAME, AgentAvatar, type AgentId } from "@/components/app/agent";
import { clock, localDayStart } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { Described, EventRef } from "../../../convex/lib/eventWords";
import { agentNames, THREAD } from "./threads";

type NightEvent = Described & { actor: { agent: AgentId } };
const isAgent = (event: Described): event is NightEvent => event.actor.agent !== null && event.actor.agent in THREAD;

const W = 1100;
const H = 292;
const C = { x: W / 2, y: H, rx: 400, ry: 214 };
/** Where along the arc each face stands, for one to four of them. */
const PLACES: Record<number, number[]> = { 1: [0.5], 2: [0.3, 0.7], 3: [0.17, 0.5, 0.83], 4: [0.17, 0.385, 0.615, 0.83] };
const point = (t: number, r = 0) => [C.x - (C.rx + r) * Math.cos(Math.PI * t), C.y - (C.ry + r) * Math.sin(Math.PI * t)] as const;
const arc = (from: number, to: number) => {
  const [x1, y1] = point(from);
  const [x2, y2] = point(to);
  return `M${x1} ${y1}A${C.rx} ${C.ry} 0 0 1 ${x2} ${y2}`;
};

export function nightEvents(events: Described[] | undefined, included: (agent: string) => boolean = () => true) {
  return (events ?? []).filter(isAgent).filter((event) => included(event.actor.agent)).slice(0, 4);
}

/** The latest thing each agent did today, up to four of them, in the order they happened. `events` is newest first. */
export function todayEvents(events: Described[] | undefined, now: number, timezone: string) {
  const start = localDayStart(now, timezone);
  const seen = new Set<string>();
  return (events ?? [])
    .filter(isAgent)
    .filter((event) => event.described && event.at >= start && event.at <= now && !seen.has(event.actor.agent) && seen.add(event.actor.agent))
    .slice(0, 4)
    .reverse();
}

export type TeamDay = { part: "night" | "today"; events: NightEvent[] } | { part: "team"; agents: AgentId[] };

export function teamDay({ night, today, agents }: { night: NightEvent[]; today: NightEvent[]; agents: AgentId[] }): TeamDay {
  if (night.length) return { part: "night", events: night };
  if (today.length) return { part: "today", events: today };
  return { part: "team", agents };
}

export function TeamArc({ day, timezone, onOpen, brief = false, children }: { day: TeamDay; timezone: string; onOpen: (ref: EventRef) => void; /** Something needs the owner: on a phone the team's line steps aside, so the decision comes sooner. */ brief?: boolean; children: React.ReactNode }) {
  const night = day.part === "night";
  const faces = day.part === "team" ? day.agents.map((agent) => ({ agent, event: null })) : day.events.map((event) => ({ agent: event.actor.agent, event }));
  const n = faces.length;
  const places = PLACES[n] ?? Array.from({ length: n }, (_, i) => 0.08 + (0.84 / (n - 1)) * i);
  const cuts = [0, ...places.slice(1).map((t, i) => (t + places[i]) / 2), night ? 0.965 : 1];
  const names = agentNames(faces.map((face) => face.agent));
  const said = day.part === "team" ? (n === 1 ? "is on your team." : "are on your team.") : night ? "worked overnight." : "worked today.";
  const line = (event: NightEvent) => (
    <>
      <span className="block text-xs text-muted-foreground">{clock(event.at, timezone)}</span>
      <span className="line-clamp-2 text-[13px] leading-snug text-foreground">
        <span className="font-semibold text-strong">{event.actor.label}</span> {event.text}
      </span>
    </>
  );
  const focus = "rounded-md hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
  return (
    // Wide: the whole night over the greeting. Narrower: the greeting, then who worked, so the day still starts right under it.
    <div data-day={day.part} className="@4xl/main:relative @4xl/main:mx-auto @4xl/main:aspect-[1100/292] @4xl/main:w-full @4xl/main:max-w-[1100px]">
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden focusable="false" className="pointer-events-none absolute inset-0 hidden size-full @4xl/main:block">
          <defs>
            <linearGradient id="night-fill" x1="0" x2="1">
              <stop offset="0" stopColor="#9a78ff" stopOpacity=".3" />
              <stop offset=".6" stopColor="#9a78ff" stopOpacity=".16" />
              <stop offset="1" stopColor="#ffb84d" stopOpacity=".28" />
            </linearGradient>
          </defs>
          <path d={`${arc(0, 1)}Z`} fill="url(#night-fill)" />
          {n ? null : <path d={arc(0, 1)} fill="none" stroke="#9a78ff" strokeOpacity=".35" strokeWidth="6" />}
          {faces.map(({ agent }, i) => (
            <path key={agent} d={arc(cuts[i], cuts[i + 1])} fill="none" stroke={THREAD[agent]} strokeWidth="6" />
          ))}
          {night ? (
            <>
              <circle cx={point(0.95)[0]} cy={point(0.95)[1]} r="28" fill="#ffb84d" opacity=".28" />
              <circle cx={point(0.95)[0]} cy={point(0.95)[1]} r="15" fill="#ffb84d" />
            </>
          ) : null}
        </svg>
        <ol aria-label={`${night ? "Overnight" : day.part === "today" ? "Today" : "Your team"}: ${names}`} className="hidden @4xl/main:block">
          {faces.map(({ agent, event }, i) => {
            const t = places[i];
            const [x, y] = point(t);
            const side = t < 0.25 ? "left" : t > 0.75 ? "right" : "top";
            const ref = event?.ref;
            const spot = { left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` };
            const place = cn(
              "absolute w-40 text-left",
              side === "left" && "right-[calc(100%+1.75rem)] -translate-y-1/2 text-right",
              side === "right" && "left-[calc(100%+1.75rem)] -translate-y-1/2",
              side === "top" && "bottom-[calc(100%+1.5rem)] w-56 -translate-x-1/2 text-center",
            );
            return (
              <li key={agent} className="absolute size-0" style={spot}>
                <span className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${THREAD[agent]}` }}>
                  <AgentAvatar agent={agent} size="md" />
                </span>
                {event === null ? (
                  <span className={cn(place, "text-[13px] font-semibold text-strong", side === "top" && "w-24")}>{AGENT_NAME[agent]}</span>
                ) : ref ? (
                  <button type="button" onClick={() => onOpen(ref)} className={cn(place, focus)}>
                    {line(event)}
                  </button>
                ) : (
                  <span className={place}>{line(event)}</span>
                )}
              </li>
            );
          })}
        </ol>
        <div className="@4xl/main:absolute @4xl/main:inset-x-[24%] @4xl/main:bottom-5 @4xl/main:grid @4xl/main:justify-items-center @4xl/main:text-center">{children}</div>
        <p className={cn("mt-3 flex items-center gap-3 text-sm text-muted-foreground @4xl/main:hidden", n > 4 && "flex-wrap gap-y-2.5", n === 0 && "hidden", brief && "@max-lg/main:hidden")}>
          <span aria-hidden className="flex shrink-0 -space-x-1.5">
            {faces.map(({ agent }) => (
              <span key={agent} className="rounded-full bg-card" style={{ boxShadow: `0 0 0 2.5px ${THREAD[agent]}` }}>
                <AgentAvatar agent={agent} size="sm" />
              </span>
            ))}
          </span>
          <span>
            <span className="font-medium text-strong">{names}</span> {said}
          </span>
        </p>
    </div>
  );
}
