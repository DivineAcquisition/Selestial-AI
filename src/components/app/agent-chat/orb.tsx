import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { LogoCircle } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

export type Activity = "idle" | "working" | "waiting";

const SIZES = { sm: "size-7", md: "size-9", lg: "size-11", xl: "size-20" } as const;

/**
 * An agent's face in a ring that shows what it is doing (globals.css .agent-orb): a turning light while it
 * works, an amber breath while it waits on a decision, still when idle. Decorative: the state is also written.
 */
export function AgentOrb({ agent, activity = "idle", size = "md", className }: { agent: string; activity?: Activity; size?: keyof typeof SIZES; className?: string }) {
  return (
    <span className={cn("agent-orb inline-flex shrink-0 items-center justify-center rounded-full bg-card leading-none", SIZES[size], className)} data-activity={activity} aria-hidden>
      {size === "xl" ? (
        <span className="size-full overflow-hidden rounded-full">
          {/* eslint-disable-next-line @next/next/no-img-element -- the same portrait AgentAvatar serves, at a larger size */}
          <img src={`/agents/${agent}.webp`} alt="" className="size-full object-cover" />
        </span>
      ) : (
        <AgentAvatar agent={agent as AgentId} size={size === "lg" ? "lg" : size === "md" ? "md" : "sm"} />
      )}
    </span>
  );
}

/** Selestial AI in the same ring as the agents: the logo fills the whole circle. */
export function SelestialOrb({ activity = "idle", size = "md", className }: { activity?: Activity; size?: keyof typeof SIZES; className?: string }) {
  return (
    <span className={cn("agent-orb inline-flex shrink-0 items-center justify-center rounded-full bg-card leading-none", SIZES[size], className)} data-activity={activity} aria-hidden>
      <LogoCircle className="size-full" />
    </span>
  );
}

export const ACTIVITY_WORDS: Record<Activity, string> = { idle: "Ready", working: "Working…", waiting: "Waiting on you" };
