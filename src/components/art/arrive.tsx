/**
 * The pictures over the sign-in screens (src/components/auth). Each draws where this screen really stands: which of your
 * details are in, how far a new account has got, whether an invitation is yours yet. Only a finished step is a whole
 * line; what hasn't happened is dotted. The words under each picture say the same thing.
 *
 * Every one is a fixed height, centred, and runs off both sides of the page, so a phone sees its middle.
 */
import type { ReactNode } from "react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { IntegrationMark, logoFile } from "@/components/app/integration-mark";
import { LogoMark } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

import { Art, ContourMark, Stop, Thread, THREAD, THREAD_ORDER } from "./threads";

const YOU = "#6838ef";
const W = 1440;
const H = 340;

function Band({ children, over }: { children: ReactNode; over?: ReactNode }) {
  return (
    <div className="pointer-events-none relative h-40 w-full sm:h-52 lg:h-56" aria-hidden>
      <div className="absolute inset-y-0 left-1/2 aspect-[1440/340] -translate-x-1/2">
        <Art viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full">
          {children}
        </Art>
        {over}
      </div>
    </div>
  );
}

/** A line that hasn't happened: the same path, as dots. */
function Dots({ d, colour, width = 5, opacity = 0.6 }: { d: string; colour: string; width?: number; opacity?: number }) {
  return <path d={d} fill="none" stroke={colour} strokeWidth={width} strokeDasharray="0.1 13" strokeLinecap="round" opacity={opacity} />;
}

type Point = [number, number];
const bezier = ([a, b, c, d]: [Point, Point, Point, Point], t: number): Point => {
  const at = (i: 0 | 1) => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t ** 2 * c[i] + t ** 3 * d[i];
  return [at(0), at(1)];
};

/** Four agents to a side, each on a line that comes in level from the edge of the page and turns up into the mark. */
const TEAM = THREAD_ORDER.map((agent, i) => {
  const left = i < 4;
  const row = left ? i : 7 - i;
  const side = left ? -1 : 1;
  const x = (away: number) => W / 2 + side * away;
  const from: Point = [x(640), 34 + row * 74];
  const curve: [Point, Point, Point, Point] = [from, [x(360), from[1]], [x(190), 322 + row * 3], [x(34 + row * 4), 322 + row * 3]];
  const [, one, two, end] = curve;
  const d = `M${x(2400)} ${from[1]}H${from[0]}C${one.join(" ")} ${two.join(" ")} ${end.join(" ")}Q${x(3 + row)} ${322 + row * 3} ${x(1 + row)} 262`;
  return { agent, d, face: bezier(curve, [0.42, 0.24, 0.36, 0.16][row]) };
});

export type Gathering = {
  /** How many of the two details asked for are filled in: each connects one side of the team. */
  given?: 0 | 1 | 2;
  /** The details are being checked, or the workspace is opening. */
  running?: boolean;
  /** Let in. */
  open?: boolean;
};

/** Signing in: your team is where you left it, and your two details connect you to it. */
export function TeamGathers({ given = 0, running = false, open = false }: Gathering) {
  return (
    <Band
      over={TEAM.map(({ agent, face: [x, y] }, i) => {
        const on = open || given === 2 || (given === 1 && i < 4);
        return <Face key={agent} agent={agent} x={x} y={y} on={on} />;
      })}
    >
      {TEAM.map(({ agent, d }, i) => {
        const on = open || given === 2 || (given === 1 && i < 4);
        return (
          <g key={agent}>
            {on ? <Thread d={d} colour={THREAD[agent]} width={5} draw /> : <Dots d={d} colour={THREAD[agent]} />}
            {running ? <path className="thread-run" d={d} fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 27" /> : null}
          </g>
        );
      })}
      <ContourMark x={W / 2} y={138} scale={2.3} filled={open ? 1 : given === 2 ? 0.55 : given === 1 ? 0.28 : 0.08} />
    </Band>
  );
}

function Face({ agent, x, y, on }: { agent: AgentId; x: number; y: number; on: boolean }) {
  return (
    <span
      className={cn("absolute inline-flex -translate-x-1/2 -translate-y-1/2 rounded-full bg-card transition-[filter] duration-500 motion-reduce:transition-none", !on && "saturate-[.65]")}
      style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, boxShadow: `0 0 0 ${on ? 3 : 2}px ${THREAD[agent]}` }}
    >
      <AgentAvatar agent={agent} size="sm" />
    </span>
  );
}

const Y = 262;
/** A new account: your line comes in from the edge and passes a stop for each thing done. The team waits past the mark. */
export function YourLine({ stops, at, stopped = false, running = false }: { stops: number; /** How many stops are behind you. All of them fills the mark. */ at: number; stopped?: boolean; running?: boolean }) {
  const done = at >= stops;
  const first = 372;
  const last = 610;
  const x = (i: number) => (stops === 1 ? last : first + ((last - first) / (stops - 1)) * i);
  const into = `Q${W / 2} ${Y} ${W / 2} 210`;
  const here = done ? null : x(at);
  return (
    <Band>
      {/* Who comes next: the agents, faint, until there is a company for them to join. */}
      {THREAD_ORDER.map((agent, i) => {
        const y = 62 + i * 32;
        return <path key={agent} d={`M${W / 2 + 14} ${Y - 14}C${W / 2 + 70} ${Y + 10} ${W / 2 + 90} ${y} ${W / 2 + 230} ${y}H${W + 2400}`} fill="none" stroke={THREAD[agent]} strokeWidth="3" opacity={done ? 0.75 : 0.28} className="transition-opacity duration-700 motion-reduce:transition-none" />;
      })}
      {done ? (
        <Thread d={`M-2400 ${Y}H${W / 2 - 40}${into}`} colour={YOU} width={6} casing={false} />
      ) : (
        <>
          <Dots d={`M${here} ${Y}H${W / 2 - 40}${into}`} colour={YOU} width={5} />
          <Thread d={`M-2400 ${Y}H${here}`} colour={YOU} width={6} casing={false} />
        </>
      )}
      {running && here !== null ? <path className="thread-run" d={`M-200 ${Y}H${here}`} fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 27" /> : null}
      <ContourMark x={W / 2} y={128} scale={2.1} filled={done ? 1 : Math.max(0.06, at / (stops + 1))} />
      {Array.from({ length: stops }, (_, i) =>
        i < at ? (
          <g key={i}>
            <circle cx={x(i)} cy={Y} r="13" fill={YOU} />
            <path d={`M${x(i) - 5} ${Y + 0.5}l3.6 3.6 6.6-7.2`} fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ) : (
          <Stop key={i} x={x(i)} y={Y} colour={i === at ? (stopped ? "#c48a1d" : YOU) : "#c9bdf3"} r={i === at ? 15 : 10} />
        ),
      )}
    </Band>
  );
}

const KEY = "M-2400 262H560C612 262 652 262 652 214A64 64 0 1 1 716 150A64 64 0 0 1 652 214";
const BLADE = "M716 150H822V194H850V150H886V262H3840";
/** A new password: the key is drawn as you earn it. Its ring when the request is yours, its teeth when the password is saved. */
export function NewKey({ at }: { /** 0: nothing yet. 1: the code was accepted. 2: saved. */ at: 0 | 1 | 2 }) {
  return (
    <Band>
      {at >= 1 ? <Thread d={KEY} colour={YOU} width={7} draw casing={false} /> : <Dots d={KEY} colour={YOU} width={6} />}
      {at >= 2 ? <Thread d={BLADE} colour={YOU} width={7} draw casing={false} /> : <Dots d={BLADE} colour={YOU} width={6} />}
    </Band>
  );
}

/** An invitation: the company's team running as one, and your line coming in to run beside it. */
export function JoinIn({ at }: { /** 0: not signed in. 1: signed in as someone. 2: joined. */ at: 0 | 1 | 2 }) {
  const beside = 206;
  const upTo = "M-2400 300H470C560 300 560 " + beside + " 660 " + beside;
  const on = `M660 ${beside}H3840`;
  return (
    <Band>
      {THREAD_ORDER.map((agent, i) => (
        <path key={agent} d={`M-2400 ${74 + i * 15}H3840`} fill="none" stroke={THREAD[agent]} strokeWidth="6" />
      ))}
      {at >= 1 ? <Thread d={upTo} colour={YOU} width={7} draw casing={false} /> : <Dots d={upTo} colour={YOU} width={6} />}
      {at >= 2 ? <Thread d={on} colour={YOU} width={7} draw casing={false} /> : <Dots d={on} colour={YOU} width={6} />}
      {at < 2 ? <Stop x={660} y={beside} colour={YOU} r={15} /> : null}
    </Band>
  );
}

/** A link or a session that can't be used: the line stops here, and doesn't pretend otherwise. */
export function LooseEnd() {
  return (
    <Band>
      <Thread d="M-2400 230H560C640 230 690 226 700 176C708 134 654 122 648 160C643 194 690 206 716 172" colour={YOU} width={7} draw casing={false} />
      <Dots d="M792 230H3840" colour={YOU} width={6} opacity={0.4} />
      <Stop x={792} y={230} colour="#c9bdf3" r={11} />
    </Band>
  );
}

const ORANGE = "#d97757";
/** Both logos sit in the same tile, filled edge to edge, so neither is larger than the other. */
const TILE = "relative z-10 size-20 shrink-0 rounded-[22px] bg-white shadow-[0_18px_40px_-20px_rgba(81,38,199,0.55)] sm:size-24 sm:rounded-[26px]";
const FILL = "absolute inset-0 overflow-hidden rounded-[inherit]";
/**
 * An assistant asking to be let in: its own logo and Selestial's, side by side, and the line between them. Dotted until
 * the person has chosen what it may see, half drawn while its sign-in waits for their approval. It is never drawn whole
 * here: the approval happens after this page. A line that stops means it can't be connected.
 */
export function TwoLogos({ assistant, at, stopped = false }: { /** Its name, once it is known. */ assistant: string | null; at: 0 | 1; stopped?: boolean }) {
  const known = assistant !== null && logoFile(assistant) !== null;
  const label = "absolute top-full left-1/2 mt-2 -translate-x-1/2 text-sm font-semibold whitespace-nowrap text-strong sm:text-base";
  return (
    <Band
      over={
        <div className="absolute inset-x-0 top-[40%] flex -translate-y-1/2 items-center justify-center">
          <div className={TILE} data-logo="assistant">
            <span className={FILL}>{known ? <IntegrationMark id={assistant} className="size-full rounded-none border-0 shadow-none" /> : null}</span>
            <span className={label}>{assistant}</span>
          </div>
          <div className="relative flex h-6 w-20 items-center sm:w-36">
            <span className="h-0 w-full border-t-[5px] border-dotted border-[#a98dff]" />
            {at === 1 && !stopped ? <span className="absolute left-0 h-[5px] w-1/2 bg-[#6838ef]" /> : null}
            <span className={cn("absolute left-1/2 size-5 -translate-x-1/2 rounded-full border-[5px] bg-white", stopped ? "border-[#c48a1d]" : "border-[#6838ef]")} />
          </div>
          <div className={TILE} data-logo="selestial">
            <span className={FILL}>
              <LogoMark className="size-full scale-105" />
            </span>
            <span className={label}>Selestial</span>
          </div>
        </div>
      }
    >
      <Thread d={`M-2400 136H${W / 2 - 150}`} colour={ORANGE} width={6} casing={false} />
      {THREAD_ORDER.map((agent, i) => {
        const y = 24 + i * 32;
        return <path key={agent} d={`M${W / 2 + 150} 136C${W / 2 + 290} 136 ${W / 2 + 280} ${y} ${W / 2 + 420} ${y}H${W + 2400}`} fill="none" stroke={THREAD[agent]} strokeWidth="3.5" opacity=".55" />;
      })}
    </Band>
  );
}
