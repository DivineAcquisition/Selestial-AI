import type { UserIdentity } from "convex/server";

import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { notFound, userError } from "./errors";
import { DEMO_UNSAFE } from "./presenter/identity";
import { internalGate } from "./presenter/internalGate";
import { fvaOf, withFactorEvidence } from "./signInFactors";

type Ctx = QueryCtx | MutationCtx;

/**
 * Identity always comes from the session token (ctx.auth). It is never accepted as an argument.
 * On the presenter demo and the sandbox only their own people get past here (bootstrap Founders and the
 * internalAccess list), and on one whose settings are unsafe nobody does (convex/lib/presenter/internalGate.ts).
 * Everywhere else this changes nothing.
 */
export async function requireIdentity(ctx: Ctx): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) notFound();
  // The demo and the sandbox admit only their own people (lib/presenter/internalGate.ts). Elsewhere: no read, no change.
  const { gate } = await internalGate(ctx.db, identity);
  if (gate === "closed") throw userError(DEMO_UNSAFE, "not_allowed");
  if (gate === "not_member") notFound();
  return identity;
}

/**
 * The caller's active membership in this company. Someone signed out, a company that does not exist and a
 * company the caller is not in all get the same "Not found.", so an id tells an outsider nothing.
 */
export async function requireMember(ctx: Ctx, companyId: Id<"companies">) {
  const identity = await requireIdentity(ctx);
  const company = await ctx.db.get(companyId);
  const member = await ctx.db
    .query("members")
    .withIndex("by_company_user", (q) => q.eq("companyId", companyId).eq("userId", identity.subject))
    .unique();
  if (!company || !member || member.status !== "active") notFound();
  if (company.security?.requireTwoStep && !hasSecondFactor(await withFactorEvidence(ctx, identity))) throw userError(TWO_STEP_REQUIRED, "not_allowed");
  return { identity, member, company, companyId };
}

/** Said to a member of a company whose Owner requires two-step verification, when their sign-in has none. */
export const TWO_STEP_REQUIRED = "Your company requires two-step verification. Turn it on in your account security settings, then sign in again.";

/**
 * Whether this sign-in has ever confirmed a second factor in its session (the `fva` claim's second number is
 * not -1). A token that doesn't carry `fva` doesn't show one, so it counts as none. Callers pass the identity
 * through withFactorEvidence (convex/lib/signInFactors.ts) first: the runtime drops `fva` from the identity.
 */
export function hasSecondFactor(identity: UserIdentity): boolean {
  const fva = fvaOf(identity);
  return fva !== null && fva[1] >= 0;
}

type CompanyTables = {
  [T in TableNames]: Doc<T> extends { companyId: Id<"companies"> } ? T : never;
}[TableNames];

/**
 * Reads one record that must belong to this company. A record in another company is "Not found.", the
 * same as one that was never there. Every function that takes an id goes through this.
 */
export async function owned<T extends CompanyTables>(
  ctx: Ctx & { companyId: Id<"companies"> },
  id: Id<T>,
): Promise<Doc<T>> {
  const doc = (await ctx.db.get(id)) as (Doc<T> & { companyId: Id<"companies"> }) | null;
  if (!doc || doc.companyId !== ctx.companyId) notFound();
  return doc;
}
