/**
 * What each agent may do, read straight from the code that decides it, for the agent pages of the documentation.
 *
 * Nothing here is written by hand: the actions and where a new company starts come from the permission catalog
 * (permissionCatalog.ts), whether anything can carry an action out from capabilities.ts, the plans from the billing
 * catalog and the level names from Agent Controls. When the product changes, the documentation changes with it, so
 * an agent page can't promise an action the agent can't take.
 */
import { AGENT_CATALOG, PLANS, type PlanId } from "../billing/catalog";
import { capabilityOf, type Need } from "../controls/capabilities";
import { AGENT_PROFILES } from "../departments";
import { ACTIONS, initialLevel, PERSON_ONLY, rank, type Level } from "../permissionCatalog";
import type { Agent } from "../statuses";

/** The level names an owner sees in Settings › Agent permissions (controls/policy.ts LEVEL_WORDS). */
export const LEVEL_NAMES: Record<Level, string> = { off: "Off", propose: "Ask me first", execute_and_report: "Act and notify me", execute: "Act automatically" };

export const LEVEL_MEANING: Record<Level, string> = {
  off: "The agent doesn't do it.",
  propose: "The agent prepares it and waits in Approvals. Nothing happens until a person approves.",
  execute_and_report: "The agent does it and tells you what it did.",
  execute: "The agent does it as part of its routine work. It shows in the agent's activity.",
};

/** What each need means for an owner, in the words the readiness check uses. */
export const NEED_WORDS: Record<Need, string> = {
  sms: "Business texting set up (a texting number with an approved registration)",
  email: "Email set up for the company",
  outreach: "Texting or email set up",
  links: "Secure links for customers, cleaners and applicants (set up by Selestial)",
  pricing: "At least one published service with prices",
  google_ads: "Google Ads connected",
  google_business: "Google Business Profile connected",
  outreach_inbox: "A company inbox connected for Outreach and allowed to send (Prospector never uses Selestial's shared sender)",
  prospecting_identity: "Your business name and postal address for prospecting email",
  marketing_publishing: "Somewhere to publish connected: a Facebook Page through Meta publishing, or Google Business Profile",
};

export type ActionFact = {
  key: string;
  label: string;
  /** Where a new company starts. */
  starts: Level;
  /** The most an Owner may choose. "propose" means a person approves every time. */
  ceiling: Level;
  /** False when nothing can carry it out yet: it stays off, whatever is chosen. */
  available: boolean;
  why: string | null;
  needs: Need[];
  money: boolean;
  note: string | null;
};

export type AgentFacts = {
  agent: Agent;
  name: string;
  responsibility: string;
  completion: string;
  plans: string;
  actions: ActionFact[];
  /** Everything the agent's available actions may need before they can run. */
  needs: Need[];
  personOnly: string[];
};

function planNames(plans: readonly PlanId[]): string {
  const names = plans.map((plan) => PLANS[plan].name);
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function agentFacts(agent: Agent): AgentFacts {
  const profile = AGENT_PROFILES[agent];
  const actions = ACTIONS.filter((def) => def.agent === agent).map((def): ActionFact => {
    const capability = capabilityOf(def.key);
    return {
      key: def.key,
      label: def.label,
      starts: capability.implemented ? initialLevel(def) : "off",
      ceiling: def.ceiling,
      available: capability.implemented,
      why: capability.implemented ? null : (capability.unavailable ?? null),
      needs: capability.needs,
      money: def.money,
      note: capability.note ?? null,
    };
  });
  const needs = [...new Set(actions.filter((row) => row.available).flatMap((row) => row.needs))];
  return {
    agent,
    name: profile.name,
    responsibility: profile.responsibility,
    completion: profile.completion,
    plans: planNames(AGENT_CATALOG[agent].plans),
    actions,
    needs,
    personOnly: PERSON_ONLY.map((item) => item.label),
  };
}

/** The agent's actions grouped the way an owner thinks about them on day one. */
export function groupedActions(facts: AgentFacts) {
  const available = facts.actions.filter((row) => row.available);
  return {
    onItsOwn: available.filter((row) => rank(row.starts) >= rank("execute_and_report")),
    asksFirst: available.filter((row) => row.starts === "propose"),
    startsOff: available.filter((row) => row.starts === "off"),
    alwaysAsks: available.filter((row) => row.ceiling === "propose"),
    notAvailable: facts.actions.filter((row) => !row.available),
  };
}
