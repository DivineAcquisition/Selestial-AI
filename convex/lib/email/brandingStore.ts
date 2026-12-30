/** Reading a company's email branding, and which save a message uses (docs/email/08-branding.md). */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { fileUrl } from "../files/intake";
import { withBranding } from "./branding";
import type { CompanyBrand } from "./templates/company";

type Ctx = QueryCtx | MutationCtx;

/** The branding saved last, or null for a company that never set any. */
export async function currentBranding(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"emailBranding"> | null> {
  return ctx.db
    .query("emailBranding")
    .withIndex("by_company_revision", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
}

/**
 * The branding a message goes with: what is saved now on its first attempt, and after that the save its first attempt
 * used, or none if it had none. The email service refuses a different email under the same key, so a retry has to match.
 */
export async function brandingForMessage(ctx: Ctx, message: Pick<Doc<"messages">, "companyId" | "brandingId" | "attempts">): Promise<Doc<"emailBranding"> | null> {
  if (message.brandingId) {
    const kept = await ctx.db.get(message.brandingId);
    return kept && kept.companyId === message.companyId ? kept : null;
  }
  return message.attempts ? null : currentBranding(ctx, message.companyId);
}

/** A brand with one save's choices on it. With none, the brand exactly as it came. */
export async function brandWith(ctx: Ctx, brand: CompanyBrand, saved: Doc<"emailBranding"> | null): Promise<CompanyBrand> {
  if (!saved) return brand;
  const { logo, ...choices } = saved.choices;
  // An uploaded file is handed out only once its check is done (lib/files/intake.ts).
  return withBranding(brand, choices, choices.logoSource === "custom" && logo ? await fileUrl(ctx, logo) : null);
}
