"use client";

/**
 * A client's last twelve months as one line: a mark for every completed visit, a dip where they were away, and the next visit
 * as an open ring. Retention's face sits in a dip only when its return offer went out during it (convex/clients.ts year).
 * Everything it shows is also said under it. On a phone it slides, and starts at today.
 */
import { useQuery } from "convex/react";
import { useEffect, useRef } from "react";

import { useCompany } from "@/components/app/company";
import { ThreadFace } from "@/components/art/threads";
import { useNow } from "@/components/app/use-now";
import { breakSays, weeksAway } from "@/lib/app/client-words";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Box, Small } from "./look";

export type ClientYear = { from: number; to: number; visits: number[]; capped: boolean; breaks: { from: number; to: number | null; invitedBack: boolean }[]; nextAt: number | null };

const DAY = 86_400_000;
const WIDTH = 1000;
const LINE = 74;
/** How far ahead the line runs, so the next visit has somewhere to sit. */
const AHEAD = 32 * DAY;

/** To the hour: the line doesn't move by the minute, and the same answer is reused by every part of the page. */
export function useClientYear(customerId: Id<"customers">): { year: ClientYear | undefined; now: number } {
  const { companyId } = useCompany();
  const now = useNow();
  const asOf = Math.floor(now / 3_600_000) * 3_600_000;
  return { year: useQuery(api.clients.year, now ? { companyId, customerId, asOf } : "skip"), now };
}

export function YearLine({ year, who, timezone }: { year: ClientYear; who: string; timezone: string }) {
  const { from, to, visits, breaks, nextAt } = year;
  const slide = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (slide.current) slide.current.scrollLeft = slide.current.scrollWidth;
  }, []);
  const x = (at: number) => 24 + ((at - from) / (to + AHEAD - from)) * (WIDTH - 48);
  const next = nextAt === null ? null : Math.min(x(nextAt), WIDTH - 24);
  const first = visits[0] ?? null;
  const last = visits.at(-1) ?? null;
  const kept: [number, number][] = [];
  if (first !== null && last !== null) {
    let start = first;
    for (const gap of breaks) {
      if (gap.from > start) kept.push([start, gap.from]);
      start = gap.to ?? to;
    }
    if (last > start) kept.push([start, last]);
  }
  const spacing = visits.length > 1 ? (WIDTH - 48) / visits.length : 40;
  const bead = Math.min(10, Math.max(2, spacing * 0.32));
  const months = Array.from({ length: 13 }, (_, i) => {
    const start = new Date(from);
    return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1 + i, 1, 12);
  }).filter((at) => at < to + AHEAD - 6 * DAY);
  const alt = `${year.capped ? "Over " : ""}${visits.length} completed ${visits.length === 1 ? "visit" : "visits"} in the last 12 months. ${breaks.map((gap) => breakSays(gap, who, timezone)).join(" ")}`;
  return (
    <div tabIndex={0} role="group" aria-label="The last 12 months" ref={slide} className="overflow-x-auto rounded-xl [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-brand-500">
      <svg viewBox={`0 0 ${WIDTH} 170`} role="img" aria-label={alt} className="block w-full min-w-[38rem] text-[#6838ef] dark:text-[#a98dff]" data-year-line>
        {/* Until there is a rhythm to see: where the year will go. */}
        {visits.length < 3 ? <path d={`M24 ${LINE}H${x(to)}`} stroke="var(--color-later)" strokeWidth="4" strokeDasharray="1 12" strokeLinecap="round" /> : null}
        {kept.map(([a, b]) => (
          <path key={a} d={`M${x(a)} ${LINE}H${x(b)}`} stroke="currentColor" strokeWidth={Math.max(3, bead * 0.6)} strokeLinecap="round" />
        ))}
        {breaks.map((gap) => {
          const end = gap.to === null ? x(to) : x(gap.to);
          return <path key={gap.from} d={`M${x(gap.from)} ${LINE}Q${(x(gap.from) + end) / 2} ${LINE + 82} ${end} ${LINE}`} fill="none" stroke="var(--color-later)" strokeWidth="5" strokeDasharray="1 12" strokeLinecap="round" />;
        })}
        {last !== null && next !== null && breaks.at(-1)?.to !== null ? <path d={`M${x(last)} ${LINE}H${next}`} stroke="var(--color-later)" strokeWidth="5" strokeDasharray="1 10" strokeLinecap="round" /> : null}
        {visits.map((at, i) => (
          <circle key={`${at}-${i}`} cx={x(at)} cy={LINE} r={bead} fill="currentColor" stroke="var(--background)" strokeWidth={bead * 0.4} />
        ))}
        {next !== null ? <circle cx={next} cy={LINE} r="15" fill="var(--background)" stroke="currentColor" strokeWidth="5" /> : null}
        {months.map((at) => (
          <text key={at} x={x(at)} y="164" textAnchor="middle" fontSize="15" fill="var(--muted-foreground)">
            {new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(new Date(at))}
          </text>
        ))}
        {breaks.map((gap) => {
          const middle = (x(gap.from) + (gap.to === null ? x(to) : x(gap.to))) / 2;
          return (
            <g key={`w${gap.from}`}>
              <text x={middle} y="40" textAnchor="middle" fontSize="16" fontWeight="600" className="fill-strong">
                {weeksAway(gap, to)} weeks away
              </text>
              {gap.invitedBack ? <ThreadFace agent="retention" x={middle} y={LINE + 41} r={21} /> : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The year on a client's page. */
export function YearBox({ year, who, timezone }: { year: ClientYear; who: string; timezone: string }) {
  return (
    <Box label="Their year">
      <YearLine year={year} who={who} timezone={timezone} />
      {year.breaks.length ? (
        <div className="mt-2 grid gap-1">
          {year.breaks.map((gap) => (
            <Small key={gap.from}>{breakSays(gap, who, timezone)}</Small>
          ))}
        </div>
      ) : year.visits.length ? null : (
        <Small className="mt-2">Each visit adds a mark here when it’s done.</Small>
      )}
    </Box>
  );
}
