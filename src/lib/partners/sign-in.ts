import { AUTH, withNext } from "@/lib/auth/routes";
import { partnersPage } from "@/lib/hosts";

/**
 * Where a signed-out visitor to a portal page signs in. It remembers the page by its own address in the app: on the
 * partners host the browser shows /dashboard, which on the workspace host, where people sign in, names nothing. Someone
 * still joining makes an account; anyone else has one and signs in.
 */
export function partnerSignIn(shown: string, search = ""): string {
  const page = partnersPage(shown);
  return withNext(page === "/partners/onboarding" ? AUTH.signup : AUTH.login, `${page}${search}`);
}
