import Image from "next/image";

import { CheckCircle2, CircleDashed, Hand, Hourglass, PauseCircleIcon, type LucideIcon } from "@/components/icons";
import type { AgentId as NavAgentId } from "@/lib/app/navigation";
import { cn } from "@/lib/utils";

import type { AgentState } from "../../../convex/overview";

export type AgentId = "sales" | "recruiter" | "dispatch" | "retention" | "quality" | "customer-care" | "marketing" | "prospector";

export const AGENT_NAME: Record<AgentId, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention", quality: "Quality", "customer-care": "Care", marketing: "Marketing", prospector: "Prospector" };

/** How an agent's state is said and shown. "Active" is never one of them: the state says what is actually happening. */
export const STATE: Record<AgentState, { label: string; dot: string; icon: LucideIcon | null }> = {
  // The record says an agent holds open work, not that it is running something this second (convex/overview.ts agentWork).
  working: { label: "Open work", dot: "bg-success", icon: CircleDashed },
  waiting: { label: "Waiting on a response", dot: "bg-info", icon: Hourglass },
  needs_you: { label: "Needs your decision", dot: "bg-brand-500", icon: Hand },
  paused: { label: "Paused", dot: "bg-muted-foreground", icon: PauseCircleIcon },
  clear: { label: "Nothing open", dot: "bg-success/50", icon: CheckCircle2 },
  not_built: { label: "Not built yet", dot: "bg-border", icon: null },
};

const PIXELS = { xs: 20, sm: 28, md: 36, lg: 44, xl: 72 } as const;
const SIZE = { xs: "size-5", sm: "size-7", md: "size-9", lg: "size-11", xl: "size-18" } as const;
/** How much glass a portrait carries (violet-glass.css .glass-portrait): small faces stay clean. */
const LENS = { xs: "face", sm: "face", md: "bevel", lg: "bevel", xl: "profile" } as const;

/**
 * Where an agent's portrait is served from: public/agents/<id>.webp, the same faces the public site uses.
 * Every agent in the navigation has one, including those not built yet.
 */
export function agentPortrait(agent: string): string {
  return `/agents/${agent}.webp`;
}

/**
 * An agent's face with a dot for its state. Inside the workspace it is a small glass lens in the agent's own hue; the
 * hue says who, never how it is going. The dot is still: its colour repeats what the words beside it say, and a page
 * of agents never pulses. Decorative: the agent's name is always written beside it. An agent not built yet is shown faded.
 */
export function AgentAvatar({ agent, state, size = "md", className }: { agent: AgentId | NavAgentId; state?: AgentState; size?: keyof typeof PIXELS; className?: string }) {
  const look = state ? STATE[state] : null;
  const pixels = PIXELS[size];
  const away = state === "not_built";
  return (
    <span className={cn("glass-portrait relative inline-flex shrink-0", SIZE[size], className)} aria-hidden data-agent-avatar={agent} data-accent={away ? undefined : agent} data-lens={away ? "face" : LENS[size]}>
      <Image
        src={agentPortrait(agent)}
        alt=""
        width={pixels * 2}
        height={pixels * 2}
        className={cn("size-full rounded-full object-cover ring-1", away ? "opacity-50 grayscale ring-border" : state === "paused" ? "opacity-75 saturate-50 ring-brand-500/30" : "ring-brand-500/30")}
      />
      {look && !away ? <span className={cn("absolute -top-0.5 -right-0.5 z-[1] rounded-full border-2 border-background", size === "xs" ? "size-2" : size === "xl" ? "top-0.5 right-0.5 size-3.5" : "size-2.5", look.dot)} /> : null}
    </span>
  );
}

/**
 * The portrait that opens an agent's own page: the largest lens, with the smaller bubble that marks a profile. The
 * bubble is glass alone, so a page with one agent never looks like it is about two.
 */
export function AgentProfilePortrait({ agent, state, className }: { agent: AgentId | NavAgentId; state?: AgentState; className?: string }) {
  return (
    <span aria-hidden data-accent={agent} className={cn("relative inline-flex shrink-0 pr-3 pb-1", className)}>
      <AgentAvatar agent={agent} state={state} size="xl" />
      <span className="glass-sphere right-0 bottom-0 size-6" />
    </span>
  );
}

/** A person's or the system's mark in the activity feed. */
export function ActorAvatar({ label }: { label: string }) {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-2xs font-semibold text-muted-foreground" aria-hidden>
      {label.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export const eyebrow = "text-xs font-semibold text-brand-300";
