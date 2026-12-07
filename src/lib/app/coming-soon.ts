/**
 * What each agent that is not released yet will do, for its coming-soon page: a short pitch, a worked
 * example the page animates (something arrives, the agent works it, what comes out), the capabilities it
 * will have under the tabs already in the sidebar, and what is usable today. Plain words, no promised dates
 * and no numbers presented as results: every figure in a scene is an example and the page says so.
 */
import type { AgentId } from "./navigation";

import type { MockKind } from "@/components/agents/scene";

export type { MockKind };

export type SceneStep = { title: string; detail: string };

export type Capability = {
  /** The sidebar tab this lives under. */
  tab: string;
  title: string;
  detail: string;
  mock: MockKind;
};

export type ComingSoonAgent = {
  id: AgentId;
  name: string;
  department: string;
  pitch: string;
  /** The worked example: what arrives, how the agent works it, and what it produces. */
  scene: { trigger: SceneStep; work: string[]; outcomes: SceneStep[] };
  capabilities: Capability[];
  /** Parts already usable today, with where to find them. */
  availableNow?: { label: string; detail: string; path: string }[];
  plan: string;
  /** An example for the early-access note, in this agent's own terms. */
  notePlaceholder?: string;
};

/**
 * The agents that are not released yet. Marketing was released on December 5, 2026 (docs/marketing/00-architecture.md).
 * Prospector is built and tested but coming soon, by the Owner's decision of December 7, 2026
 * (docs/prospector/04-launch.md). The public site uses these same words (src/lib/marketing/agent-pages.ts).
 */
export const COMING_SOON: Partial<Record<AgentId, ComingSoonAgent>> = {
  prospector: {
    id: "prospector",
    name: "Prospector",
    department: "Growth",
    pitch: "Turns the cleaning capacity you have into qualified commercial conversations. It finds suitable businesses inside your service area, works out who buys cleaning there, verifies their address and writes to them from your own mailbox, within the targets, limits and permission you confirm. Interested replies go to Sales with the whole conversation.",
    scene: {
      trigger: { title: "Room for more commercial work", detail: "Two crews free on weekday evenings" },
      work: ["Finds offices, clinics and properties in your service area", "Identifies who buys cleaning there and verifies the address", "Writes a personal first email from your own mailbox"],
      outcomes: [
        { title: "A facilities manager replies", detail: "“Can someone come by for a walkthrough?”" },
        { title: "Handed to Sales", detail: "With the account's research and the whole conversation" },
        { title: "Walkthrough booked by Sales", detail: "Sales prices it and closes it" },
      ],
    },
    capabilities: [
      { tab: "Accounts", title: "Research with sources", detail: "Every fact about an account says where it came from and when. Paid lookups wait until a business passes the fit checks, and your customers and do-not-contact list are never approached.", mock: "list" },
      { tab: "Conversations", title: "Replies answered and qualified", detail: "Answers basic questions only from what you approved, stops the moment someone replies, honours an opt-out at once, and hands pricing and walkthroughs to Sales.", mock: "chat" },
      { tab: "Activity", title: "Measured on conversations", detail: "Qualified positive replies, walkthroughs booked through Sales and handoffs. Revenue stays with Sales.", mock: "bars" },
      { tab: "Playbook", title: "Your mailbox, your limits", detail: "You choose the industries, the monthly credit limit and the permission to write. Emails go on weekdays at a careful pace, with your business name, address and a way to opt out.", mock: "calendar" },
    ],
    plan: "Not released yet. We'll say what it comes with when it is.",
    notePlaceholder: "For example: we have two crews free on weekday evenings and want more office contracts.",
  },
};

export function comingSoonAgent(id: string): ComingSoonAgent | null {
  return COMING_SOON[id as AgentId] ?? null;
}
