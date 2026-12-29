/**
 * Made-up readers for HQ's previews, held to the same rules as real ones (./rules.ts), and what a plan has. No plan has
 * only Dispatch today: that reader is here to show a note being left out.
 */
import { AGENT_IDS, agentReleased, isFullPlan, PLAN_FEATURES, planIncludesAgent, planIncludesFeature, type AgentId, type PlanFeature, type PlanId } from "../billing/catalog";
import type { Role } from "../roles";
import type { Facts } from "./rules";
import { CONDITIONS } from "./schema";

const FEATURES = Object.keys(PLAN_FEATURES) as PlanFeature[];
/** The features a plan has today: on the plan, and built. */
export const featuresOf = (plan: PlanId | null) => new Set(FEATURES.filter((feature) => PLAN_FEATURES[feature].built && planIncludesFeature(plan, feature)));
export const featureName = (feature: PlanFeature): string => PLAN_FEATURES[feature].name;
export const FEATURE_CHOICES = FEATURES.filter((feature) => PLAN_FEATURES[feature].built).map((id) => ({ id, name: PLAN_FEATURES[id].name }));

const onPlan = (plan: PlanId, role: Role, developer = false): Facts => ({ agents: new Set(AGENT_IDS.filter((agent) => agentReleased(agent) && planIncludesAgent(plan, agent))), features: featuresOf(plan), fullPlan: isFullPlan(plan), role, developer, conditions: new Set(role === "owner" && isFullPlan(plan) ? CONDITIONS : []) });

export const EXAMPLE_READERS: readonly { id: string; label: string; facts: Facts }[] = [
  { id: "full", label: "Full platform (Operate), Owner", facts: onPlan("operate", "owner", true) },
  { id: "launch", label: "Launch, Manager", facts: onPlan("essentials", "manager") },
  { id: "dispatch", label: "Dispatch only, Owner (example: not a plan today)", facts: { agents: new Set<AgentId>(["dispatch"]), features: new Set(), fullPlan: false, role: "owner", developer: false, conditions: new Set() } },
  { id: "recruiter", label: "Recruiter plan, Owner", facts: onPlan("recruiter", "owner") },
];
