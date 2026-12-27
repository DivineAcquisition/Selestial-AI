/**
 * Whether a company may use a commercial feature now, for code that isn't a gated module's own write: the same answer as
 * entitledBuilders gives (lib/builders.ts refuseOutsideEntitlement), including development and the sandbox, where a
 * company with no plan yet behaves as before.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { featureVerdict, planEnded, planRequired, verifiedPlan } from "../billing/access";

export type CommercialFeature = "commercial_estimating" | "commercial_contracts" | "commercial_facilities" | "commercial_quality" | "commercial_billing" | "commercial_supplies" | "commercial_portal" | "commercial_commitments" | "commercial_portfolio";

export async function commercialVerdict(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, feature: CommercialFeature): Promise<{ ok: true } | { ok: false; words: string; /** Not released on any plan, so screens leave it out instead of explaining it. */ unreleased: boolean }> {
  const verdict = featureVerdict(company, feature);
  if (verdict.ok) return { ok: true };
  if (verdict.block === "plan" && !verifiedPlan(company) && !planRequired() && !(await planEnded(ctx, company))) return { ok: true };
  return { ok: false, words: verdict.message, unreleased: verdict.block === "not_released" };
}
