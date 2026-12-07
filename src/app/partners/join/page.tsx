import { redirect } from "next/navigation";

import { AUTH, withNext } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";

/**
 * Join: create a Selestial sign-in (or use the one you have) and continue to partner onboarding. Sign-up is the same
 * Clerk sign-up as the product; afterwards the person lands in partner onboarding, not company setup.
 */
export default function Join() {
  redirect(hrefFor(withNext(AUTH.signup, "/partners/onboarding"), hostMap(process.env)));
}
