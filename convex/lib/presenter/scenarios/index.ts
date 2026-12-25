/**
 * The presenter demo's scenarios, in the order the console lists them (docs/presenter/02-scenarios.md).
 * Each lives in its own file and moves only through the product's own doors (convex/lib/presenter/kit.ts).
 */
import { userError } from "../../errors";
import type { Scenario } from "../kit";
import type { ScenarioId } from "../schema";
import { careScenario } from "./care";
import { dispatchScenario } from "./dispatch";
import { marketingScenario } from "./marketing";
import { prospectorScenario } from "./prospector";
import { qualityScenario } from "./quality";
import { recruiterScenario } from "./recruiter";
import { retentionScenario } from "./retention";
import { salesScenario } from "./sales";
import { teamScenario } from "./team";

export const SCENARIO_LIST: readonly Scenario[] = [salesScenario, recruiterScenario, dispatchScenario, careScenario, qualityScenario, retentionScenario, marketingScenario, prospectorScenario, teamScenario].filter((row): row is Scenario => row !== null);

export function scenarioById(id: ScenarioId): Scenario {
  const found = SCENARIO_LIST.find((row) => row.id === id);
  if (!found) throw userError("That scenario is not available in this demo yet.");
  return found;
}
