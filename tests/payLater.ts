/**
 * "Pay after the visit", switched on. Online bookings pay a deposit unless the Owner allows this and chooses it on a
 * form, so a test about something other than payment says it here, as an Owner would.
 */
import type { Id } from "../convex/_generated/dataModel";
import type { PaymentPolicy } from "../convex/lib/booking/schema";
import type { T } from "./harness";

export const PAY_LATER: PaymentPolicy = { id: "later", label: "Pay after the visit", kind: "none", balanceTerms: "Invoiced after the visit." };

/** A company whose card payments are ready, without going through Stripe's onboarding. */
export async function cardPaymentsReady(t: T, companyId: Id<"companies">): Promise<void> {
  await t.run(async (ctx) => {
    const now = Date.now();
    const owner = (await ctx.db.query("members").withIndex("by_company_user", (q) => q.eq("companyId", companyId)).first())!;
    await ctx.db.insert("stripeAccounts", { companyId, accountId: "acct_ready", livemode: false, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: owner._id, createdAt: now, updatedAt: now });
  });
}

/** An Owner who allowed it and chose it on every published form that books instantly. */
export async function publishedPayLater(t: T, companyId: Id<"companies">): Promise<void> {
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique())!;
    await ctx.db.patch(settings._id, { paymentPolicies: [...settings.paymentPolicies, PAY_LATER] });
    for (const row of await ctx.db.query("bookingExperienceVersions").collect()) {
      const { definition } = row;
      if (row.companyId === companyId && definition.behavior.mode === "instant") await ctx.db.patch(row._id, { definition: { ...definition, behavior: { ...definition.behavior, paymentPolicyId: PAY_LATER.id } } });
    }
  });
}

/** Chooses it on one form's draft. The booking rules must already carry `PAY_LATER`. */
export async function choosePayLater(t: T, experienceId: Id<"bookingExperiences">): Promise<void> {
  await t.run(async (ctx) => {
    const { draft } = (await ctx.db.get(experienceId))!;
    if (draft.behavior.mode === "instant") await ctx.db.patch(experienceId, { draft: { ...draft, behavior: { ...draft.behavior, paymentPolicyId: PAY_LATER.id } } });
  });
}
