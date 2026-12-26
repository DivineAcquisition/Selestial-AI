"use client";

/**
 * A day's visits as one ring in Dispatch's colour, a house for each, in the order of the day. The line is solid between
 * visits that are covered and open at one that isn't, so a gap in the day is a gap in the ring. Pressing a house opens
 * its visit; the list under it says everything this shows, so nothing is only in the picture.
 */
import { THREAD } from "@/components/art/threads";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { clock } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { RecordRef, Visit } from "../../../../convex/overview";

const OPEN: Visit["state"][] = ["needs_coverage", "awaiting_acceptance", "partly_staffed"];
const isOpen = (visit: Visit) => OPEN.includes(visit.state);
/** Past this many a house is too small to press: the ring keeps a mark for each and the list does the rest. */
const MAX_HOUSES = 10;

const R = 118;
const at = (i: number, n: number, r = R) => {
  const angle = (-90 + (i / n) * 360) * (Math.PI / 180);
  return [160 + Math.cos(angle) * r, 160 + Math.sin(angle) * r] as const;
};

const FRAME = "grid items-center gap-5 rounded-3xl border border-(--panel-border) bg-card p-4 shadow-(--panel-shadow) @lg/main:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] @lg/main:gap-8 @lg/main:p-6";

export function TodayRing({ visits, timezone, day, onOpen, hint }: { visits: Visit[]; timezone: string; day: "today" | "tomorrow"; onOpen: (ref: RecordRef) => void; /** What to do about a day with nothing in it. */ hint?: React.ReactNode }) {
  const live = visits.filter((visit) => visit.state !== "cancelled");
  if (!live.length)
    return (
      <section aria-label={`Coverage ${day}`} className={FRAME}>
        <div className="relative mx-auto aspect-square w-full max-w-[19rem]">
          <svg viewBox="0 0 320 320" aria-hidden focusable="false" className="absolute inset-0 size-full overflow-visible">
            <circle cx="160" cy="160" r={R} fill="none" stroke={THREAD.dispatch} strokeWidth="4" strokeDasharray="1 12" strokeLinecap="round" opacity=".75" />
            <path d="M124 178V150l36-31 36 31v28ZM150 178v-19h20v19" fill="none" stroke={THREAD.dispatch} strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        </div>
        <div className="grid justify-items-center gap-2 text-center @lg/main:justify-items-start @lg/main:text-left">
          <p className="font-heading text-xl leading-snug font-semibold tracking-tight text-strong">Nothing booked {day}.</p>
          {hint}
        </div>
      </section>
    );
  const n = live.length;
  const covered = live.filter((visit) => !isOpen(visit)).length;
  const first = live.find((visit) => visit.state === "needs_coverage") ?? live.find((visit) => visit.state === "partly_staffed") ?? live.find(isOpen) ?? null;
  const open = n - covered;
  const colour = THREAD.dispatch;
  const houses = n <= MAX_HOUSES;
  return (
    <section aria-label={`Coverage ${day}`} className={FRAME}>
      <div className="relative mx-auto aspect-square w-full max-w-[19rem]">
        <svg viewBox="0 0 320 320" aria-hidden focusable="false" className="absolute inset-0 size-full overflow-visible">
          {n === 1 ? (
            <circle cx="160" cy="160" r={R} fill="none" stroke={colour} strokeWidth="6" {...(covered ? {} : { strokeDasharray: "1 12", strokeLinecap: "round" as const })} />
          ) : (
            live.map((visit, i) => {
              const [x1, y1] = at(i, n);
              const [x2, y2] = at((i + 1) % n, n);
              const gap = isOpen(visit) || isOpen(live[(i + 1) % n]);
              return <path key={visit.jobId} d={`M${x1} ${y1}A${R} ${R} 0 ${n === 1 ? 1 : 0} 1 ${x2} ${y2}`} fill="none" stroke={colour} strokeWidth={gap ? 4 : 6} opacity={gap ? 0.75 : 1} {...(gap ? { strokeDasharray: "0.5 11", strokeLinecap: "round" as const } : {})} />;
            })
          )}
          {houses ? null : live.map((visit, i) => <circle key={visit.jobId} cx={at(i, n)[0]} cy={at(i, n)[1]} r={isOpen(visit) ? 7 : 5} fill="var(--card)" stroke={isOpen(visit) ? "#d98200" : colour} strokeWidth="3" />)}
        </svg>
        {houses
          ? live.map((visit, i) => {
              const [x, y] = at(i, n);
              const gap = isOpen(visit);
              return (
                <button
                  key={visit.jobId}
                  type="button"
                  onClick={() => onOpen({ kind: "job", id: visit.jobId })}
                  aria-label={`${clock(visit.startsAt, timezone)}, ${visit.customer}: ${gap ? "needs someone" : "covered"}`}
                  className={cn("absolute grid size-13 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-[3px] bg-card transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transform-none", gap && "border-dashed")}
                  style={{ left: `${(x / 320) * 100}%`, top: `${(y / 320) * 100}%`, borderColor: gap ? "#d98200" : colour }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4", gap ? "text-warning-foreground" : "text-strong")} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
                    <path d="M4 21V10.5L12 4l8 6.5V21ZM10 21v-6h4v6" />
                  </svg>
                  <span className={cn("-mt-0.5 text-[0.6rem] leading-none font-semibold tabular-nums", gap ? "text-warning-foreground" : "text-muted-foreground")}>{clock(visit.startsAt, timezone).replace(/:00| [AP]M/g, "")}</span>
                </button>
              );
            })
          : null}
        <p className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <span className="font-heading text-[2.6rem] leading-none font-semibold tracking-tight text-strong tabular-nums">
            {covered} of {n}
          </span>
          <span className="mt-1.5 text-sm text-muted-foreground">covered {day}</span>
        </p>
      </div>
      <div className="grid justify-items-center gap-3 text-center @lg/main:justify-items-start @lg/main:text-left">
        {first ? (
          <>
            <p className="font-heading text-xl leading-snug font-semibold tracking-tight text-balance text-strong">
              {clock(first.startsAt, timezone)} {first.state === "awaiting_acceptance" ? "is waiting for an answer" : first.state === "partly_staffed" ? "is short a cleaner" : "needs someone"}
            </p>
            <p className="text-sm text-muted-foreground">
              {first.customer}, {first.place}
              {open > 1 ? ` · ${open - 1} more open` : ""}
            </p>
            <Button variant="primary" className="min-h-11" onClick={() => onOpen({ kind: "job", id: first.jobId })}>
              {first.state === "awaiting_acceptance" ? "See the offer" : "Find cover"}
              <ArrowRight aria-hidden />
            </Button>
          </>
        ) : (
          <>
            <p className="font-heading text-xl leading-snug font-semibold tracking-tight text-strong">Everyone’s covered.</p>
            <p className="text-sm text-muted-foreground">Every visit {day} has a cleaner who said yes.</p>
          </>
        )}
      </div>
    </section>
  );
}
