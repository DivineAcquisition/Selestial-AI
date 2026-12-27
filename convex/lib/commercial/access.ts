/** Whether a company may use a commercial feature now, for code that isn't a gated module's own write (lib/billing/access.ts featureOpen). */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { featureOpen } from "../billing/access";

export type CommercialFeature =
  | "commercial_estimating"
  | "commercial_contracts"
  | "commercial_facilities"
  | "commercial_quality"
  | "commercial_billing"
  | "commercial_supplies"
  | "commercial_portal"
  | "commercial_commitments"
  | "commercial_portfolio";

export const commercialVerdict = (ctx: QueryCtx | MutationCtx, company: Doc<"companies">, feature: CommercialFeature) => featureOpen(ctx, company, feature);
