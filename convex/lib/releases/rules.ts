/**
 * Who a note is for (docs/releases/00-runbook.md, "Who gets it"). A rule is read against facts looked up at the moment of
 * sending, never against what they were when it was written. Pure: HQ's example readers (./readers.ts) and real people pass
 * the same test. A browser reads this file too, so nothing here imports the internal catalog.
 */
import type { PlanFeature } from "../billing/catalog";
import { AGENT_CATALOG, type AgentId } from "../billing/publicCatalog";
import type { ChangelogEntry } from "../docs/changelog";
import type { DocAudience } from "../docs/model";
import { agentOfArea, type ReleaseArea } from "../docs/releaseNotes";
import type { ProductFrequency } from "../notify/schema";
import type { Role } from "../roles";
import type { Condition, EditionKind } from "./schema";

export type Rule = { agents: AgentId[]; fullPlan: boolean; feature?: PlanFeature; roles: Role[]; condition?: Condition };
/** What is true of one membership now. */
export type Facts = { agents: ReadonlySet<AgentId>; features: ReadonlySet<PlanFeature>; fullPlan: boolean; role: Role; developer: boolean; conditions: ReadonlySet<Condition> };

const TEAM: Role[] = ["owner", "manager", "office"];
/** Records a Recruiter-only company may read but not work. */
const FULL_PLAN_AREAS: readonly ReleaseArea[] = ["booking", "clients", "schedule"];
const OWNER_AREAS: readonly ReleaseArea[] = ["billing", "api"];

/** A first answer from the note's own area, for staff to confirm. With no area there is none: a person has to say. */
export function suggestedRule(entry: Pick<ChangelogEntry, "area" | "audience">): Rule | undefined {
  if (entry.audience === "developers") return { agents: [], fullPlan: false, roles: ["owner"] };
  if (!entry.area) return undefined;
  const agent = agentOfArea(entry.area);
  if (agent) return { agents: [agent], fullPlan: false, roles: TEAM };
  return { agents: [], fullPlan: FULL_PLAN_AREAS.includes(entry.area), roles: OWNER_AREAS.includes(entry.area) ? ["owner"] : TEAM };
}

/** Whether someone may be told about a note: nothing they can't open is ever described to them as theirs. */
export function fits(rule: Rule | undefined, audience: DocAudience, facts: Facts): boolean {
  if (!rule || !rule.roles.includes(facts.role)) return false;
  if (audience === "developers" && !facts.developer) return false;
  if (rule.fullPlan && !facts.fullPlan) return false;
  if (rule.feature && !facts.features.has(rule.feature)) return false;
  if (rule.condition && !facts.conditions.has(rule.condition)) return false;
  return rule.agents.length === 0 || rule.agents.some((agent) => facts.agents.has(agent));
}

/** Which emails each choice brings. A digest repeats nothing already sent, so weekly readers rarely see a recap. */
export function wants(frequency: ProductFrequency, kind: EditionKind): boolean {
  if (kind === "announcement") return true;
  return kind === "weekly" ? frequency === "weekly" : frequency !== "major";
}

export const CONDITION_WORD: Record<Condition, string> = { instant_form_default_payment: "with a live form that books instantly and no payment chosen on it" };

const ROLE_WORD: Record<Role, string> = { owner: "Owners", manager: "Managers", office: "Office members", supervisor: "Supervisors" };
const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

export function ruleWords(rule: Rule | undefined, audience: DocAudience, nameOf: (feature: PlanFeature) => string): string {
  if (!rule) return "Nobody yet: choose who this is for";
  const plan = rule.agents.length ? `on a plan with ${rule.agents.map((agent) => AGENT_CATALOG[agent].name).join(" or ")}` : rule.feature ? `on a plan with ${nameOf(rule.feature)}` : rule.fullPlan ? "on Launch, Operate or Expand" : "on any plan";
  return `${list(rule.roles.map((role) => ROLE_WORD[role]))} ${plan}${rule.condition ? `, ${CONDITION_WORD[rule.condition]}` : ""}${audience === "developers" ? ", with developer access" : ""}`;
}
