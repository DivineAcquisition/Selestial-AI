"use client";

/**
 * A client's last twelve months as a ring: a bead for every completed visit, open where they stopped, and closed again
 * by Retention's line when its return offer went out during the break (convex/clients.ts year). It starts at the top a
 * year ago and comes round to today. Everything it shows is also said in the list beside it.
 */
import { useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Card } from "@/components/app/clients/bits";
import { useNow } from "@/components/app/use-now";

import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Thread, THREAD, ThreadFace } from "./threads";

export type ClientYear = { from: number; to: number; visits: number[]; capped: boolean; breaks: { from: number; to: number | null; invitedBack: boolean }[]; nextAt: number | null };

const R = 112;
const O = 160;
const DAY = 24 * 60 * 60 * 1000;
const date = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric" }).format(new Date(at));

export function YearRing({ year, name, timezone }: { year: ClientYear; name: string; timezone: string }) {
  const { from, to, visits, breaks, capped, nextAt } = year;
  // The last visit of the year and the first never touch: the ring keeps a small opening at the top, where today is.
  const angle = (at: number) => ((at - from) / (to - from)) * (2 * Math.PI - 0.16) + 0.08 - Math.PI / 2;
  const point = (at: number, r = R) => [O + r * Math.cos(angle(at)), O + r * Math.sin(angle(at))] as const;
  const arc = (a: number, b: number) => {
    const [x1, y1] = point(a);
    const [x2, y2] = point(b);
    return `M${x1} ${y1}A${R} ${R} 0 ${angle(b) - angle(a) > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
  };
  const first = visits[0] ?? null;
  const last = visits.at(-1) ?? null;
  const kept: [number, number][] = [];
  if (first !== null && last !== null) {
    let start = first;
    for (const gap of breaks) {
      if (gap.from > start) kept.push([start, gap.from]);
      if (gap.to !== null) start = gap.to;
    }
    if (breaks.at(-1)?.to !== null && last > start) kept.push([start, last]);
  }
  const bead = Math.min(6.5, Math.max(1.6, (2 * Math.PI * R) / Math.max(visits.length, 1) / 3));
  const months = Array.from({ length: 12 }, (_, i) => from + (i + 0.5) * ((to - from) / 12));
  const count = `${capped ? "Over " : ""}${visits.length} ${visits.length === 1 ? "visit" : "visits"}`;
  return (
    <div className="grid items-center gap-6 @2xl/main:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]" data-year-ring>
      <div className="relative mx-auto w-full max-w-[17rem]">
        <svg viewBox="0 0 320 320" aria-hidden focusable="false" className="block w-full text-[#6838ef] [--thread-under:var(--card)] dark:text-[#a98dff]">
          <circle cx={O} cy={O} r={R - 27} fill="none" stroke="var(--border)" />
          {months.map((at) => {
            const [x, y] = point(at, R + 30);
            return (
              <text key={at} x={x} y={y + 4} textAnchor="middle" fontSize="12" fill="var(--muted-foreground)">
                {new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short" }).format(new Date(at))}
              </text>
            );
          })}
          {/* Until there is a rhythm to see: where the year will go. */}
          {visits.length > 2 ? null : <circle cx={O} cy={O} r={R} fill="none" stroke="currentColor" opacity=".4" strokeWidth="4" strokeDasharray="0.5 10" strokeLinecap="round" />}
          {breaks.map((gap) => (
            <path key={gap.from} d={arc(gap.from, gap.to ?? to)} fill="none" stroke="var(--muted-foreground)" opacity=".55" strokeWidth="3" strokeDasharray="0.5 8" strokeLinecap="round" />
          ))}
          {kept.map(([a, b]) => (
            <Thread key={a} d={arc(a, b)} colour="currentColor" width={4.5} />
          ))}
          {breaks.map((gap) => {
            if (!gap.invitedBack || gap.to === null) return null;
            const [x1, y1] = point(gap.from);
            const [x2, y2] = point(gap.to);
            const [cx, cy] = point((gap.from + gap.to) / 2, R - 56);
            return <Thread key={`r${gap.from}`} d={`M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}`} colour={THREAD.retention} width={4.5} />;
          })}
          {visits.map((at, i) => {
            const [x, y] = point(at);
            return <circle key={`${at}-${i}`} cx={x} cy={y} r={bead} fill="var(--card)" stroke="currentColor" strokeWidth={bead * 0.45} />;
          })}
          {breaks.map((gap) => {
            if (!gap.invitedBack || gap.to === null) return null;
            const [x, y] = point((gap.from + gap.to) / 2, R - 27);
            return <ThreadFace key={`f${gap.from}`} agent="retention" x={x} y={y} r={14} />;
          })}
        </svg>
        <p className="absolute inset-0 grid place-content-center text-center">
          <span className="font-heading text-3xl font-semibold tracking-tight text-strong tabular-nums">{capped ? `${visits.length}+` : visits.length}</span>
          <span className="text-xs text-muted-foreground">{visits.length === 1 ? "visit" : "visits"}</span>
        </p>
      </div>
      <ol className="grid gap-3 text-sm">
        <li>
          <span className="block font-medium text-strong">{first === null ? "No visits in the last 12 months" : `${count} completed`}</span>
          <span className="text-muted-foreground">
            {first === null || last === null ? "Each completed visit adds a mark to the ring." : date(first, timezone) === date(last, timezone) ? `On ${date(first, timezone)}.` : `From ${date(first, timezone)} to ${date(last, timezone)}.`}
          </span>
        </li>
        {breaks.map((gap) => (
          <li key={gap.from} className={gap.invitedBack ? "border-l-4 pl-3" : ""} style={gap.invitedBack ? { borderColor: THREAD.retention } : undefined}>
            <span className="block font-medium text-strong">
              {gap.to === null ? `No visit since ${date(gap.from, timezone)}` : `A break of ${Math.round((gap.to - gap.from) / (7 * DAY))} weeks`}
            </span>
            <span className="text-muted-foreground">
              {gap.to === null
                ? gap.invitedBack
                  ? "Retention sent a return offer. Nothing is booked yet."
                  : `Longer than ${name}’s usual time between visits, and nothing is booked.`
                : `${date(gap.from, timezone)} to ${date(gap.to, timezone)}. ${gap.invitedBack ? "Came back after Retention’s return offer." : "Then they booked again."}`}
            </span>
          </li>
        ))}
        {nextAt !== null ? (
          <li>
            <span className="block font-medium text-strong">Next visit</span>
            <span className="text-muted-foreground">{date(nextAt, timezone)}</span>
          </li>
        ) : null}
      </ol>
    </div>
  );
}

/** The card on a client's page, from their first day: a dotted ring until there are visits to join up. */
export function ClientYearCard({ customerId, name }: { customerId: Id<"customers">; name: string }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  // To the hour: the ring does not move by the minute, and the same answer is reused.
  const asOf = Math.floor(now / 3_600_000) * 3_600_000;
  const year = useQuery(api.clients.year, now ? { companyId, customerId, asOf } : "skip");
  if (year === undefined) return <Skeleton className="h-72 rounded-2xl" />;
  return (
    <Card title="The last 12 months">
      <YearRing year={year} name={name} timezone={timezone} />
    </Card>
  );
}
