/** The thread drawings on Selestial's own pages. All server-rendered; the words are real text, never part of a picture. */
import Image from "next/image";
import Link from "next/link";

import { AGENT_NAME, agentPortrait, type AgentId } from "@/components/app/agent";
import { lineAt, PEGGED, peggedAt, WashingLineArt } from "@/components/marketing/town-art";
import { agentPagePath, type AgentPage } from "@/lib/marketing/agent-pages";
import { ONE_TEXT, SIGNATURES } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

import { Art, Signature, Stop, Thread, THREAD, THREAD_ORDER, ThreadFace } from "./threads";

function Face({ agent, size, className }: { agent: AgentId; size: number; className?: string }) {
  return <Image src={agentPortrait(agent)} alt="" width={size * 2} height={size * 2} className={cn("shrink-0 rounded-full object-cover", className)} style={{ width: size, height: size, boxShadow: `0 0 0 3px ${THREAD[agent]}` }} />;
}

/** Eight agents, one line: each draws what it is for and hands the line to the next. Every one opens its own page. */
export function EightSignatures({ className }: { className?: string }) {
  return (
    <ul aria-label={SIGNATURES.label} className={cn("grid grid-cols-2 gap-y-8 lg:grid-cols-4 lg:gap-y-12", className)}>
      {THREAD_ORDER.map((agent) => (
        <li key={agent}>
          <Link href={agentPagePath(agent)} className="group block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            <Signature agent={agent} className="w-full transition-transform duration-300 group-hover:-translate-y-1 motion-reduce:transform-none" />
            <span className="mt-3 flex items-center gap-3 px-2 sm:px-4">
              <Face agent={agent} size={40} />
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-strong group-hover:text-[#5126c7] sm:text-[17px]">{AGENT_NAME[agent]}</span>
                <span className="block text-[13px] leading-snug text-muted-foreground sm:text-sm">{SIGNATURES.does[agent]}</span>
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * One message with three requests in it, each going to the agent that does it. The text and who gets each part are
 * checked against the reader the product uses (convex/lib/clientCare/read.ts) by marketing.test.tsx.
 */
export function OneText() {
  const X = [180, 540, 900];
  const from = [400, 540, 680];
  return (
    <div>
      <div className="relative z-10 mx-auto max-w-[680px] rounded-[28px] rounded-bl-lg border border-border bg-white px-6 py-6 shadow-[0_24px_50px_-28px_rgba(66,35,149,0.45)] sm:px-10 sm:py-8">
        <p className="text-[13px] font-medium text-muted-foreground">{ONE_TEXT.from}</p>
        <p className="mt-2 text-[21px] leading-[1.7] tracking-[-0.015em] text-strong sm:text-[27px]">
          {ONE_TEXT.parts.map((part) => (
            <span key={part.agent}>
              {part.before}
              <mark className="bg-transparent font-semibold text-inherit" style={{ backgroundImage: `linear-gradient(transparent 76%, ${THREAD[part.agent]}73 76%)` }}>
                {part.words}
              </mark>
              {part.after}{" "}
            </span>
          ))}
        </p>
      </div>
      <Art viewBox="0 0 1080 150" className="relative z-20 -mt-px hidden w-full md:block">
        {ONE_TEXT.parts.map((part, i) => (
          <Thread key={part.agent} casing={false} colour={THREAD[part.agent]} width={5} d={`M${from[i]} 0C${from[i]} 96 ${X[i]} 40 ${X[i]} 150`} />
        ))}
        {ONE_TEXT.parts.map((part, i) => (
          <Stop key={part.agent} x={from[i]} y={0} colour={THREAD[part.agent]} />
        ))}
      </Art>
      <ol className="mt-6 grid gap-5 md:mt-0 md:grid-cols-3 md:gap-8">
        {ONE_TEXT.parts.map((part) => (
          <li key={part.agent} className="flex items-start gap-4 border-l-4 py-1 pl-4 md:flex-col md:items-center md:gap-0 md:border-0 md:p-0 md:text-center" style={{ borderColor: THREAD[part.agent] }}>
            <Face agent={part.agent} size={64} />
            <div className="md:mt-4">
              <h3 className="text-[17px] font-semibold text-strong">{AGENT_NAME[part.agent]}</h3>
              <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{part.does}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-8 text-center text-sm text-muted-foreground">{ONE_TEXT.note}</p>
    </div>
  );
}

/** An agent's own page: its line runs through one real piece of its work, then up and round its portrait. */
export function AgentLoop({ agent }: { agent: AgentId }) {
  const colour = THREAD[agent];
  return (
    <Art viewBox="0 0 438 400" className="mx-auto w-full max-w-[290px] max-lg:-mb-14 lg:max-w-none">
      {/* The way up from the journey under it. On a small screen the journey is a list, and the loop stands on its own. */}
      <g className="max-lg:hidden">
        <Thread draw casing={false} colour={colour} width={7} d="M330 400C338 372 344 340 340 300" />
      </g>
      <Thread draw casing={false} colour={colour} width={7} d="M340 300C332 190 292 62 196 46C96 30 32 116 40 208C50 330 190 330 340 300C392 290 424 250 470 246C540 240 640 262 1000 250" />
      <ThreadFace agent={agent} x={186} y={184} r={98} />
      <Stop x={340} y={300} colour={colour} r={12} />
    </Art>
  );
}

const STOPS = [40, 324, 608, 892];
const HEIGHTS = [84, 118, 70, 96];

/** The four moments of the agent's worked example, on its line. On a small screen the line runs down the side of the list. */
export function AgentJourney({ agent }: { agent: AgentPage }) {
  const colour = THREAD[agent.id];
  const { trigger, work, outcomes } = agent.scene;
  const moments = [trigger.title, work[1] ?? work[0], outcomes[0].title, outcomes[1]?.title ?? outcomes[0].title];
  const line = `M-600 96H-60C-20 96 0 ${HEIGHTS[0]} ${STOPS[0]} ${HEIGHTS[0]}${STOPS.slice(1)
    .map((x, i) => `C${(STOPS[i] + x) / 2} ${HEIGHTS[i]} ${(STOPS[i] + x) / 2} ${HEIGHTS[i + 1]} ${x} ${HEIGHTS[i + 1]}`)
    .join("")}C960 96 1032 72 1044 0`;
  return (
    <div>
      <Art viewBox="0 0 1152 140" className="hidden w-full lg:block">
        {THREAD_ORDER.filter((id) => id !== agent.id).map((id, i) => (
          <Thread key={id} faint colour={THREAD[id]} width={6} d={`M-600 ${26 + i * 15}C200 ${-14 + i * 15} 700 ${62 + i * 15} 1900 ${10 + i * 15}`} />
        ))}
        <Thread draw colour={colour} width={7} d={line} />
        {STOPS.map((x, i) => (
          <Stop key={x} x={x} y={HEIGHTS[i]} colour={colour} r={11} />
        ))}
      </Art>
      <ol aria-label={`One example of ${agent.name}'s work`} className="relative grid gap-6 border-l-[6px] pl-6 lg:grid-cols-[284px_284px_284px_minmax(0,1fr)] lg:gap-0 lg:border-0 lg:pl-0" style={{ borderColor: colour }}>
        {moments.map((moment, i) => (
          <li key={moment} className="relative lg:pr-8 lg:pl-5">
            <span aria-hidden className="absolute top-1 -left-[37px] size-5 rounded-full border-4 bg-white lg:hidden" style={{ borderColor: colour }} />
            <span className="block text-[13px] font-medium text-muted-foreground">{SIGNATURES.moments[i]}</span>
            <span className="mt-0.5 block text-[16px] leading-snug font-semibold text-strong">{moment}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The washing line of jobs, each with its agent's line running from under it down to one place: the button that follows. */
export function HandOff({ className }: { className?: string }) {
  const lines = (first: number, last: number, foot: number) =>
    PEGGED.slice(first, last + 1).map((job, i) => {
      const x = peggedAt(first + i);
      const from = lineAt(x) + 118;
      const to = 600 + (i - (last - first) / 2) * 20;
      return <Thread key={job.agent} d={`M${x} ${from}C${x} ${(from + foot) / 2 + 20} ${to} ${(from + foot) / 2 - 20} ${to} ${foot}`} colour={THREAD[job.agent]} width={6} casing={false} draw />;
    });
  return (
    <div className={className} aria-hidden>
      {/* The lines are under the cards, so each one starts from behind its own. A phone shows the middle three. */}
      <div className="relative max-md:hidden">
        <Art viewBox="0 0 1200 400" className="w-full">
          {lines(0, 4, 400)}
        </Art>
        <WashingLineArt className="absolute inset-x-0 top-0 w-full" />
      </div>
      <div className="relative -mx-5 sm:-mx-8 md:hidden">
        <Art viewBox="296 40 608 330" className="w-full">
          {lines(1, 3, 370)}
        </Art>
        <WashingLineArt narrow className="absolute inset-x-0 top-0 w-full max-w-none" />
      </div>
    </div>
  );
}

/** The eight agents, side by side across the whole page: the foot of the site starts from them. */
export function AgentLines({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("grid gap-1 sm:gap-1.5", className)}>
      {THREAD_ORDER.map((agent) => (
        <span key={agent} className="h-1 sm:h-1.5" style={{ background: THREAD[agent] }} />
      ))}
    </div>
  );
}

/** One line that comes in from the edge of the page and turns into the question. */
export function QuestionLine({ className }: { className?: string }) {
  return (
    <Art viewBox="60 60 440 640" className={className}>
      <Thread d="M-2400 640H120C178 640 150 430 141 350A165 165 0 1 1 420 420C370 480 330 490 330 570" colour="#6838ef" width={15} casing={false} />
      <circle cx="330" cy="650" r="18" fill="#6838ef" />
    </Art>
  );
}
