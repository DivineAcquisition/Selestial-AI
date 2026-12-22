/**
 * The outcomes an Owner can choose in setup ("What would you like help with?"), which agent does each, and whether this
 * company can have it. Pure, and shared by the functions and the screens, so the server and the browser never
 * disagree about what a card says.
 *
 * Access is never decided here from a URL, a role switch or a client flag: `outcomeAccess` reads the company's verified
 * plan, its bonuses, the release state of each plan (who may buy it today), and which agents are paused, through the
 * same entitlement answer every other screen reads (lib/billing/entitlements.ts). The functions call it again at
 * every write and before anything is built, so a stale tab cannot widen access.
 *
 * Three words matter:
 *   requested   the Owner chose it (setup.priority and setup.secondary)
 *   included    the company's verified plan opens its agent, and the agent isn't paused
 *   fulfilled   setup's batch holds work for it (lib/activation/outcomes.ts), which `included` alone never proves
 */
import type { AgentId } from "../billing/publicCatalog";
import type { AgentAccess } from "../billing/entitlements";
import type { Priority } from "./schema";

/** The eight outcome cards, in the order the screen shows them. "pricing" and "booking" are older ids kept under Sales. */
export const OUTCOME_IDS = ["sales", "recruiter", "dispatch", "retention", "marketing", "prospector", "care", "quality"] as const;
export type OutcomeId = (typeof OUTCOME_IDS)[number];

export type OutcomeInfo = {
  id: OutcomeId;
  /** The card's title: what the Owner wants help with. */
  title: string;
  /** One short promise under the title: what setup prepares first. Never a result it can't show. */
  promise: string;
  agent: AgentId;
  /** Where the agent's own workspace is, for "Set up later" and for links after the build. */
  href: string;
};

export const OUTCOMES: Record<OutcomeId, OutcomeInfo> = {
  sales: {
    id: "sales",
    title: "Answer leads and prepare quotes",
    promise: "A quote or booking form preview, and answers to common questions.",
    agent: "sales",
    href: "/app/agents/sales",
  },
  recruiter: {
    id: "recruiter",
    title: "Hire cleaners",
    promise: "A hiring role, application and screening questions for your review.",
    agent: "recruiter",
    href: "/app/agents/recruiter",
  },
  dispatch: {
    id: "dispatch",
    title: "Keep jobs covered",
    promise: "A coverage review of your real upcoming jobs and cleaners.",
    agent: "dispatch",
    href: "/app/agents/dispatch",
  },
  retention: {
    id: "retention",
    title: "Bring customers back",
    promise: "Follow-up opportunities found in your customer history.",
    agent: "retention",
    href: "/app/agents/retention",
  },
  marketing: {
    id: "marketing",
    title: "Plan a campaign",
    promise: "A campaign brief for one of your services, for your review. Nothing is launched or posted.",
    agent: "marketing",
    href: "/app/agents/marketing",
  },
  prospector: {
    id: "prospector",
    title: "Find commercial clients",
    promise: "A draft commercial targeting strategy for you to confirm. Nothing is researched or sent.",
    agent: "prospector",
    href: "/app/agents/prospector/strategy",
  },
  care: {
    id: "care",
    title: "Handle customer requests",
    promise: "Care's Playbook checked, and the policies only you can decide listed.",
    agent: "customer-care",
    href: "/app/agents/customer-care",
  },
  quality: {
    id: "quality",
    title: "Check completed cleans",
    promise: "A draft quality standard for finished cleans, for you to adjust and publish.",
    agent: "quality",
    href: "/app/agents/quality/standards",
  },
};

/** Older saved ids, read as the outcome card that now holds them. Saved values are never rewritten. */
const LEGACY: Partial<Record<Priority, OutcomeId>> = {
  pricing: "sales",
  booking: "sales",
};

/** The outcome card a saved priority belongs to. */
export function outcomeOf(priority: Priority): OutcomeId {
  return LEGACY[priority] ?? (priority as OutcomeId);
}

/** The agent that does a saved priority's work. */
export function agentOfPriority(priority: Priority): AgentId {
  return OUTCOMES[outcomeOf(priority)].agent;
}

/**
 * What one outcome is for this company:
 *   included      the verified plan opens it, and its agent isn't paused
 *   paused        on the plan, but the Owner paused its agent: nothing is prepared until they resume it
 *   proposed      no plan yet: the plan named in `plan` (one anyone can buy today) would include it
 *   upgrade       not on the verified plan; the plan named in `plan` can be bought today and includes it
 *   waitlist      only a waitlisted or invitation-only plan includes it: no price, no checkout
 *   unavailable   no plan includes it that is sold or waitlisted, or it isn't released
 */
export type OutcomeState = "included" | "paused" | "proposed" | "upgrade" | "waitlist" | "unavailable";

export type OutcomeAccess = {
  id: OutcomeId;
  agent: AgentId;
  agentName: string;
  state: OutcomeState;
  /** The plan that would open it (proposed, upgrade, waitlist). A waitlisted plan never carries a price. */
  plan: { id: string; name: string; monthlyCents: number | null } | null;
  /** One line for the card, in the Owner's words. Never a promise of work the plan doesn't include. */
  words: string;
};

/** Selectable on the main list: what the company has, or could have with a plan it can buy today. */
export const SELECTABLE: readonly OutcomeState[] = ["included", "paused", "proposed", "upgrade"];

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/**
 * Every outcome for this company, from the entitlement answer (lib/billing/entitlements.ts entitlementsOf) and the
 * agents the Owner paused. `agents` is that answer's list, so the release state of each plan is already applied.
 * `proposed` names, for a company with no plan where one is required, the plan anyone can buy today that includes
 * each agent (lib/billing/entitlements.ts eligiblePlanFor).
 */
export function outcomeAccess(agents: readonly AgentAccess[], paused: readonly string[], proposed: Partial<Record<AgentId, OutcomeAccess["plan"]>> = {}): OutcomeAccess[] {
  return OUTCOME_IDS.map((id) => {
    const info = OUTCOMES[id];
    const access = agents.find((row) => row.agent === info.agent);
    const base = {
      id,
      agent: info.agent,
      agentName: access?.name ?? info.agent,
      plan: null,
    };
    if (!access)
      return {
        ...base,
        state: "unavailable",
        words: "Not available right now.",
      };
    switch (access.state) {
      case "included":
      case "awaiting_setup":
      case "open":
        return paused.includes(info.agent)
          ? {
              ...base,
              state: "paused",
              words: `${access.name} is paused. Resume it to have this prepared.`,
            }
          : {
              ...base,
              state: "included",
              words: `${access.name} handles this.`,
            };
      case "needs_plan": {
        // A company still choosing its plan: name the plan anyone can buy today that would include it, never one that isn't sold.
        const plan = proposed[info.agent] ?? null;
        return plan
          ? {
              ...base,
              state: "proposed",
              plan,
              words: `${access.name} handles this on ${plan.name}${plan.monthlyCents ? ` (${dollars(plan.monthlyCents)} a month)` : ""}.`,
            }
          : {
              ...base,
              state: "unavailable",
              words: `${access.name} isn't on a plan you can choose today.`,
            };
      }
      case "upgrade":
        return {
          ...base,
          state: "upgrade",
          plan: access.plan,
          words: `${access.name} handles this on ${access.plan?.name ?? "an upgraded plan"}.`,
        };
      case "waitlist":
        return {
          ...base,
          state: "waitlist",
          plan: access.plan,
          words: `${access.name} is on ${access.plan?.name ?? "a plan"}, which opens from its waitlist.`,
        };
      default:
        return {
          ...base,
          state: "unavailable",
          words: access.state === "not_released" ? `${access.name} isn't released yet.` : `${access.name} isn't on a plan you can choose today.`,
        };
    }
  });
}

/** Whether a saved priority may be chosen now. A legacy id answers for its outcome card. */
export function selectable(access: readonly OutcomeAccess[], priority: Priority): boolean {
  const row = access.find((item) => item.id === outcomeOf(priority));
  return row !== undefined && SELECTABLE.includes(row.state);
}

/** Whether a saved priority's work may be built now: on the verified plan (or open where no plan is needed), not paused. */
export function buildable(access: readonly OutcomeAccess[], priority: Priority): boolean {
  return access.find((item) => item.id === outcomeOf(priority))?.state === "included";
}
