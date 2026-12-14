/**
 * Versioned grants that keep a promise made to companies already subscribed (lib/billing/catalog.ts
 * PROSPECTOR_OPERATE_COMMITMENT). Written only here, only from billing sync's copy of Autumn's record, and never taken
 * back by sync: a company that leaves Operate keeps the record, and catalog.ts bonusApplies decides whether it applies on
 * the plan it has.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { PROSPECTOR_OPERATE_COMMITMENT } from "./catalog";
import type { Projection } from "./projection";

/**
 * Records the Prospector commitment for a company whose Operate subscription (any Operate price, trial included) started
 * before Prospector moved to Expand. Once per company. Returns whether it was recorded now.
 */
export async function grantOperateCommitment(ctx: MutationCtx, companyId: Id<"companies">, projection: Pick<Projection, "plan" | "subscription">): Promise<boolean> {
  const startedAt = projection.subscription.startedAt;
  if (projection.plan !== "operate" || startedAt === null || startedAt >= PROSPECTOR_OPERATE_COMMITMENT.before) return false;
  const company = await ctx.db.get(companyId);
  if (!company) return false;
  const have = company.agentBonuses ?? [];
  if (have.some((bonus) => bonus.agent === PROSPECTOR_OPERATE_COMMITMENT.agent && bonus.reason === "operate_commitment")) return false;
  await ctx.db.patch(companyId, { agentBonuses: [...have, { agent: "prospector", reason: "operate_commitment", since: startedAt, version: PROSPECTOR_OPERATE_COMMITMENT.version }] });
  return true;
}
