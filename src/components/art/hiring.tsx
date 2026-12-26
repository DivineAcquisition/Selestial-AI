/** Recruiter's line (threads.tsx), drawn as what each setup question is about: the people, the terms, the pay, the inbox. */
import { cn } from "@/lib/utils";

import { Art, Stop, Thread, THREAD } from "./threads";

const GREEN = THREAD.recruiter;
const COMPANY = "#6838ef";
const PERSON = 144;
/** More than this and they'd be too small to be people; the line runs on, dotted, and the number says how many. */
export const DRAWN = 5;

/** One line that becomes as many people as there are openings. */
export function PeopleLine({ count, className }: { count: number; className?: string }) {
  const shown = Math.min(DRAWN, Math.max(1, count));
  const width = 176 + PERSON * shown;
  const people = Array.from({ length: shown }, (_, i) => {
    const x = i * PERSON;
    return `H${88 + x}C${88 + x} 124 ${126 + x} 116 ${146 + x} 108C${116 + x} 92 ${120 + x} 36 ${160 + x} 36C${200 + x} 36 ${204 + x} 92 ${174 + x} 108C${194 + x} 116 ${232 + x} 124 ${232 + x} 170`;
  }).join("");
  const more = count > DRAWN;
  return (
    <Art key={shown} viewBox={`0 20 ${width} 160`} className={cn("mx-auto", className)}>
      <Thread d={`M0 170${people}${more ? "" : `H${width}`}`} colour={GREEN} width={7} draw casing={false} />
      {more ? <path d={`M${width - 80} 170H${width}`} stroke={GREEN} strokeWidth="7" strokeDasharray="0.1 14" strokeLinecap="round" /> : null}
    </Art>
  );
}

/** An employee's line joins the company's and stays; a contractor's comes in for each job and goes again. */
export function TermsDrawing({ kind, className }: { kind: "employee" | "contractor"; className?: string }) {
  return (
    <Art viewBox="0 0 200 76" className={className}>
      <path d="M0 62H200" stroke={COMPANY} strokeWidth="6" />
      {kind === "employee" ? (
        <Thread d="M0 12C44 12 48 52 88 52H200" colour={GREEN} width={6} casing={false} />
      ) : (
        <>
          <Thread d="M0 14C20 14 22 54 40 54S57 14 75 14S92 54 110 54S127 14 145 14S162 54 180 54C190 54 194 42 200 30" colour={GREEN} width={6} casing={false} />
          {[40, 110, 180].map((x) => (
            <Stop key={x} x={x} y={58} colour={COMPANY} r={7} />
          ))}
        </>
      )}
    </Art>
  );
}

/** A whole ring is one job, or one hour. A share fills its part of the job; an hourly rate pays for the whole hour. */
export function PayRing({ part, className }: { /** 0 to 1. */ part: number; className?: string }) {
  return (
    <Art viewBox="0 0 220 220" className={className}>
      <circle cx="110" cy="110" r="98" fill="none" stroke="var(--border)" strokeWidth="9" />
      <g transform="rotate(-90 110 110)">
        <circle cx="110" cy="110" r="98" fill="none" stroke={GREEN} strokeWidth="9" pathLength={100} strokeDasharray={`${Math.max(0, Math.min(1, part)) * 100} 200`} className="transition-[stroke-dasharray] duration-300 motion-reduce:transition-none" />
      </g>
    </Art>
  );
}

/** The same line folding itself into an envelope. Whole once an inbox is connected; dotted until then. */
export function InboxLine({ connected, className }: { connected: boolean; className?: string }) {
  const d = "M0 170H84V52L160 112L236 52V170H320M84 52H236";
  return (
    <Art viewBox="0 30 320 150" className={className}>
      {connected ? <Thread d={d} colour={GREEN} width={7} draw casing={false} /> : <path d={d} fill="none" stroke={GREEN} strokeWidth="6" strokeDasharray="0.1 12" strokeLinecap="round" strokeLinejoin="round" />}
    </Art>
  );
}
