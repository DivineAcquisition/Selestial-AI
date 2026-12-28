/** Whether a company may make and run workflows of its own: its plan includes them, and Workflows are switched on for it. */
import type { Doc } from "../../../_generated/dataModel";
import { featureVerdict, planRequired, verifiedPlan } from "../../billing/access";
import { workflowsOn } from "../../dispatch/coverRule";

type Row = Pick<Doc<"companies">, "plan" | "workflows">;
export type MayCustom = { ok: true } | { ok: false; code: "off" | "plan"; words: string };

/** The plan rule: built-in workflows on every plan with that agent, a company's own on Operate and Expand. Without live billing a company with no plan keeps working, as its agents do. */
export function mayRunCustom(company: Row): MayCustom {
  if (!workflowsOn(company)) return { ok: false, code: "off", words: "Workflows aren't switched on for your company yet." };
  if (!verifiedPlan(company) && !planRequired()) return { ok: true };
  const verdict = featureVerdict(company, "advanced_workflows");
  return verdict.ok ? { ok: true } : { ok: false, code: "plan", words: "Workflows you make yourself are part of the Operate and Expand plans. The built-in ones stay as they are on your plan." };
}
