"use client";

import { AnimatePresence } from "motion/react";

import { newActivity, useHighlights } from "@/components/motion/changes";
import { LiveRow, useArrivals } from "@/components/motion/live";
import { HandoffChip, handoffOf } from "@/components/app/agentic/handoff";
import { EmptyState } from "@/components/app/agentic/empty";
import { ActorAvatar, AgentAvatar } from "@/components/app/agent";
import { ago } from "@/lib/app/format";

import type { Described, EventRef } from "../../../../convex/lib/eventWords";

type Shown = Described & { repeats: number };

/**
 * Runs of the same line in a row (one person saving setup again and again) become one line with a count,
 * so a burst of identical events does not push everything else off the list. Lines that open different
 * records are never merged.
 */
export function collapseRepeats(events: Described[]): Shown[] {
  const out: Shown[] = [];
  for (const event of events) {
    const last = out[out.length - 1];
    if (last && last.actor.label === event.actor.label && last.actor.agent === event.actor.agent && last.text === event.text && JSON.stringify(last.ref ?? null) === JSON.stringify(event.ref ?? null)) last.repeats += 1;
    else out.push({ ...event, repeats: 1 });
  }
  return out;
}

/**
 * What the team did, newest first. Every line is an event from the record and opens what it is about. A line
 * that arrives while the page is open steps in at the top and is highlighted once; a handoff shows who the
 * work went from and to.
 */
export function ActivityFeed({ events, now, timezone, onOpen, empty }: { events: Described[]; now: number; timezone: string; onOpen: (ref: EventRef) => void; empty?: string }) {
  const rows = collapseRepeats(events);
  const list = useHighlights(new Map(rows.map(row => [row.id, String(row.at)])), newActivity);
  const arrived = useArrivals(rows.map((row) => row.id));
  if (events.length === 0) return <EmptyState inline title={empty ?? "Nothing has happened yet."} />;
  return (
    <ol ref={list} className="grid gap-0.5">
      <AnimatePresence initial={false}>
      {rows.map((event) => {
        const ref = event.ref;
        const handoff = handoffOf(event.type);
        const body = (
          <>
            {event.actor.agent ? <AgentAvatar agent={event.actor.agent} size="sm" /> : <ActorAvatar label={event.actor.label} />}
            <span className="min-w-0 flex-1 text-sm leading-snug">
              <span className="font-medium text-strong">{event.actor.label}</span> <span className="text-foreground">{event.text}</span>
              {handoff ? <> <HandoffChip handoff={handoff} person={event.actor.kind === "agent" ? "A person" : event.actor.label} arrived={arrived.has(event.id)} /></> : null}
              {event.repeats > 1 ? <span className="text-muted-foreground"> · {event.repeats} times</span> : null}
              <span className="mt-0.5 block text-xs text-muted-foreground">{ago(event.at, now, timezone)}</span>
            </span>
          </>
        );
        return (
          <LiveRow key={event.id} arrived={arrived.has(event.id)} data-highlight={event.id} className="rounded-lg">
            {ref ? (
              <button type="button" onClick={() => onOpen(ref)} className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
                {body}
              </button>
            ) : (
              <div className="flex items-start gap-2.5 py-2">{body}</div>
            )}
          </LiveRow>
        );
      })}
      </AnimatePresence>
    </ol>
  );
}
