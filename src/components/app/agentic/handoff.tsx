"use client";

/**
 * Handoffs: work moving from one owner to another, read from the event's type. Only event types that record
 * a handoff are named here, each with the side it comes from and the side it goes to; every other event is
 * not a handoff and shows no handoff. "person" is whoever took or returned the work: the event's own actor.
 */
import { motion } from "motion/react";

import { AGENT_NAME, AgentAvatar, type AgentId } from "@/components/app/agent";
import { ArrowRight } from "@/components/icons";
import { DURATION } from "@/components/motion/live";
import { useCalm } from "@/components/motion/preferences";

export type Side = AgentId | "person";
export type Handoff = { from: Side; to: Side };

/** The agent that owns each kind of record a person can take over and hand back. */
const OWNER: Record<string, AgentId> = {
  opportunity: "sales",
  application: "recruiter",
  care_request: "customer-care",
  dispatch: "dispatch",
  quality_case: "quality",
  retention_case: "retention",
};

/** Handoffs between agents, by event type. */
const BETWEEN: Record<string, Handoff> = {
  "prospector.handed_off": { from: "prospector", to: "sales" },
  "opportunity.booked": { from: "sales", to: "dispatch" },
};

/** The handoff an event records, or null when it records none. */
export function handoffOf(type: string): Handoff | null {
  if (BETWEEN[type]) return BETWEEN[type];
  const [subject, what] = type.split(".");
  const agent = OWNER[subject];
  if (!agent) return null;
  if (what === "taken_over") return { from: agent, to: "person" };
  if (what === "handed_back") return { from: "person", to: agent };
  return null;
}

/** The handoff in words, for a screen reader and a tooltip: "From Sales to Dispatch". */
export function handoffWords(handoff: Handoff, person: string): string {
  const name = (side: Side) => (side === "person" ? person : AGENT_NAME[side]);
  return `From ${name(handoff.from)} to ${name(handoff.to)}`;
}

function Face({ side, person }: { side: Side; person: string }) {
  if (side !== "person") return <AgentAvatar agent={side} size="xs" />;
  return (
    <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-2xs font-semibold text-muted-foreground">
      {person.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * The two sides of a handoff with an arrow between them. When the event arrived while the page was open
 * (`arrived`), the arrow travels once from one side to the other; otherwise it is simply drawn.
 */
export function HandoffChip({ handoff, person, arrived = false }: { handoff: Handoff; person: string; arrived?: boolean }) {
  const calm = useCalm();
  const words = handoffWords(handoff, person);
  const travel = arrived && !calm;
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-1 py-0.5 align-middle" title={words} data-handoff={`${handoff.from}>${handoff.to}`}>
      <span className="sr-only">{words}</span>
      <Face side={handoff.from} person={person} />
      <motion.span
        aria-hidden
        className="inline-flex text-brand-300"
        initial={travel ? { x: -4, opacity: 0 } : false}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: DURATION.enter * 2, ease: [0.2, 0, 0, 1], delay: 0.08 }}
      >
        <ArrowRight className="size-3" />
      </motion.span>
      <Face side={handoff.to} person={person} />
    </span>
  );
}
