/**
 * The thread system: every agent is one line in its portrait's own colour, and each picture made of these lines shows
 * something that really happens (an agent joining the company, a request going to whoever does it, a client coming back).
 * A line is never the only signal: the agent's face or name is always beside it. The SVGs are decorative and hidden from
 * a screen reader; the words around them say the same thing.
 */
import { useId, type ReactNode } from "react";

import { AGENT_NAME, agentPortrait, type AgentId } from "@/components/app/agent";
import { MARK } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

export const THREAD: Record<AgentId, string> = {
  marketing: "#ff8f70",
  prospector: "#7f95ff",
  sales: "#9a78ff",
  retention: "#ee82d2",
  dispatch: "#ffae35",
  quality: "#4fb8ff",
  "customer-care": "#d08fd0",
  recruiter: "#3fcf9c",
};
/** The order they are always listed in: Growth, Operations, Team. */
export const THREAD_ORDER = Object.keys(THREAD) as AgentId[];

/** A smooth S from one point to the next, leaving and arriving level. */
export const across = (x1: number, y1: number, x2: number, y2: number) => `M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`;

/** One line: a gap in the page's own colour so it reads as passing over what is under it, a soft halo, and the line. */
export function Thread({ d, colour, width = 6, faint = false, draw = false, casing = true }: { d: string; colour: string; width?: number; faint?: boolean; /** Draws itself once, when motion is allowed. */ draw?: boolean; casing?: boolean }) {
  const line = { d, fill: "none", strokeLinecap: "round" as const, ...(draw ? { pathLength: 1, className: "thread-draw" } : {}) };
  return (
    <g opacity={faint ? 0.28 : undefined}>
      {casing && !faint ? <path d={d} fill="none" stroke="var(--thread-under, var(--background))" strokeWidth={width + 8} /> : null}
      {faint ? null : <path {...line} stroke={colour} strokeWidth={width + 4} opacity={0.22} />}
      <path {...line} stroke={colour} strokeWidth={faint ? width / 2 : width} />
    </g>
  );
}

/** An agent's portrait inside a drawing, ringed in its colour. */
export function ThreadFace({ agent, x, y, r }: { agent: AgentId; x: number; y: number; r: number }) {
  const id = useId();
  return (
    <g>
      <clipPath id={id}>
        <circle cx={x} cy={y} r={r} />
      </clipPath>
      <circle cx={x} cy={y} r={r + Math.max(3, r * 0.06)} fill={THREAD[agent]} />
      <image href={agentPortrait(agent)} x={x - r} y={y - r} width={r * 2} height={r * 2} clipPath={`url(#${id})`} />
    </g>
  );
}

/** A stop on a line: something that happened there. */
export function Stop({ x, y, colour, r = 9 }: { x: number; y: number; colour: string; r?: number }) {
  return <circle cx={x} cy={y} r={r} fill="var(--thread-stop, #fff)" stroke={colour} strokeWidth={r * 0.45} />;
}

/** The logo mark cut in fine contours, for the place where the lines arrive. Its centre is (x, y); it is 100 * scale tall. */
export function ContourMark({ x, y, scale, filled = 1 }: { x: number; y: number; scale: number; /** 0 to 1: how much of it is there, from its point up. */ filled?: number }) {
  const id = useId();
  const at = (s: number) => `translate(${x} ${y}) scale(${s}) translate(-29.1 -40)`;
  return (
    <g>
      <defs>
        <linearGradient id={`${id}p`} x1="0" y1="0" x2=".6" y2="1">
          <stop offset="0" stopColor="#a98dff" />
          <stop offset=".5" stopColor="#6838ef" />
          <stop offset="1" stopColor="#5126c7" />
        </linearGradient>
        <radialGradient id={`${id}g`}>
          <stop offset="0" stopColor="#8e6df6" stopOpacity=".3" />
          <stop offset="1" stopColor="#8e6df6" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={x} cy={y} r={scale * 86} fill={`url(#${id}g)`} />
      {filled < 1 ? (
        <>
          <path d={MARK} transform={at(scale)} fill="#a98dff" opacity=".22" />
          <clipPath id={`${id}c`}>
            <rect x={x - scale * 40} y={y - scale * 40 + scale * 100 * (1 - filled)} width={scale * 80} height={scale * 100 * filled + 4} />
          </clipPath>
        </>
      ) : null}
      <g clipPath={filled < 1 ? `url(#${id}c)` : undefined}>
      <path d={MARK} transform={at(scale)} fill={`url(#${id}p)`} />
      {Array.from({ length: 24 }, (_, i) => {
        const s = scale * (1 - i * 0.04);
        return <path key={i} d={MARK} transform={at(s)} fill="none" stroke="#fff" strokeWidth={0.85 / s} opacity={0.4} />;
      })}
      </g>
    </g>
  );
}

/**
 * Each agent's own line: it runs in level, draws what the agent is for, and runs out level at the same height, so eight
 * of them side by side are one line. The box is 320 by 190 and the line enters and leaves at y = 170.
 */
const SIGNATURE: Record<AgentId, { d: string; extra?: string }> = {
  marketing: { d: "M0 170H84C104 170 108 152 108 134V84L206 40V158L108 116M108 134C108 176 140 176 140 150V130M206 158C240 176 270 170 320 170", extra: "M226 74q16 24 0 50M246 58q28 40 0 82" },
  prospector: { d: "M0 170H66V74H116V108H164V38H226V170H320", extra: "M182 62h26M182 86h26M182 110h26M84 98h14M84 122h14" },
  sales: { d: "M0 170C70 170 66 36 98 44S82 176 116 152 140 84 158 104 158 150 178 134 196 92 212 118 222 164 256 150 290 170 320 170" },
  retention: { d: "M0 170C150 170 238 176 238 104C238 30 92 26 92 104C92 150 146 158 178 132C196 116 182 88 160 96C132 108 180 170 320 170" },
  dispatch: { d: "M0 170C70 170 130 176 160 164C124 122 104 100 108 74C114 26 206 26 212 74C216 100 196 122 160 164C200 176 260 170 320 170", extra: "M143 80a17 17 0 1 0 34 0a17 17 0 1 0-34 0" },
  quality: { d: "M0 170C56 170 62 98 92 100C112 102 128 134 144 150L236 40C250 24 262 40 252 62C238 96 246 170 320 170" },
  "customer-care": { d: "M0 170C70 170 130 178 160 164C96 122 82 62 122 50C146 43 158 62 160 78C162 62 174 43 198 50C238 62 224 122 160 164C200 178 260 170 320 170" },
  recruiter: { d: "M0 170H88C88 124 126 116 146 108C116 92 120 36 160 36C200 36 204 92 174 108C194 116 232 124 232 170H320" },
};

/** `crop`: the drawing on its own, for a small place. `drawn`: how much of it is there yet, 0 to 1; the rest is dotted. */
export function Signature({ agent, crop = false, drawn = 1, className }: { agent: AgentId; crop?: boolean; drawn?: number; className?: string }) {
  const { d, extra } = SIGNATURE[agent];
  const colour = THREAD[agent];
  const part = drawn < 1 ? { pathLength: 100, strokeDasharray: `${Math.max(0, drawn) * 100} 200`, className: "thread-grow" } : {};
  return (
    <svg viewBox={crop ? "56 14 208 172" : "0 0 320 190"} aria-hidden focusable="false" className={cn("block", className)}>
      {drawn < 1 ? <path d={d} fill="none" stroke={colour} strokeWidth="4" strokeDasharray="0.1 11" strokeLinecap="round" strokeLinejoin="round" opacity=".55" /> : null}
      <path d={d} {...part} fill="none" stroke={colour} strokeWidth="13" opacity=".16" strokeLinejoin="round" />
      <path d={d} {...part} fill="none" stroke={colour} strokeWidth={crop ? 9 : 7} strokeLinejoin="round" />
      {extra && drawn >= 1 ? <path d={extra} fill="none" stroke={colour} strokeWidth="5" strokeLinecap="round" opacity=".75" /> : null}
    </svg>
  );
}

/** A picture's frame: decorative, and allowed to run past its own box so a line can leave the page. */
export function Art({ viewBox, className, children, fit }: { viewBox: string; className?: string; children: ReactNode; fit?: string }) {
  return (
    <svg viewBox={viewBox} preserveAspectRatio={fit} aria-hidden focusable="false" className={cn("pointer-events-none block overflow-visible", className)}>
      {children}
    </svg>
  );
}

/** "Sales, Dispatch and Recruiter". */
export const agentNames = (agents: readonly AgentId[]) => agents.map((agent) => AGENT_NAME[agent]).join(", ").replace(/, ([^,]*)$/, " and $1");
