/**
 * A sign-in confirmed in the last ten minutes, by either factor: the person is at the keyboard now.
 *
 * Asked of an Owner before a change that would let someone keep or widen access after a session is taken over
 * (section 23 of docs/reliability): handing over the company, raising a member's role or inviting a Manager,
 * making or rotating an API key, authorizing a partner or a webhook destination, giving Selestial Support Manage
 * access, turning the team's two-step rule off, and entering a texting or job-system key. Taking access away
 * (removing a member, revoking a key, ending support access) never asks: that must stay quick in an incident.
 *
 * The refusal carries the code `recent_sign_in`, so the app asks the person to confirm it's them and tries the
 * same request once more (src/components/app/confirm-sign-in.tsx). The server decides from the verified factor
 * ages alone (convex/lib/signInFactors.ts); nothing the browser says counts.
 */
import type { UserIdentity } from "convex/server";

import { notFound, userError } from "./errors";
import { withFactorEvidence } from "./signInFactors";
import { firstFactorAge, secondFactorAge } from "./support/access";
import { RECENT_VERIFICATION_MINUTES } from "./support/catalog";

type AuthCtx = Parameters<typeof withFactorEvidence>[0];

/** Whether this identity confirmed a factor in the last ten minutes. */
export function signedInRecently(identity: UserIdentity): boolean {
  const ages = [firstFactorAge(identity), secondFactorAge(identity)].filter((age): age is number => age !== null && age >= 0);
  return ages.some((age) => age <= RECENT_VERIFICATION_MINUTES);
}

/** Refuses unless the caller confirmed a factor in the last ten minutes. `what` finishes "To …". */
export async function requireRecentSignIn(ctx: AuthCtx, what: string): Promise<void> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) notFound();
  if (signedInRecently(await withFactorEvidence(ctx, identity))) return;
  throw userError(`To ${what}, confirm it's you first (it needs a sign-in from the last ten minutes).`, "recent_sign_in");
}
