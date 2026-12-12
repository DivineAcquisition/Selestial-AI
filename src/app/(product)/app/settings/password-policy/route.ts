import { NextResponse } from "next/server";

import { passwordSettings } from "@/lib/auth/policy.server";

/**
 * The password rules, in the sign-in service's own form, for the Security settings page.
 *
 * They are public: the sign-up and reset-password pages show the same rules to anyone, read from the sign-in
 * service's public settings. So this needs no session, and it keeps working on a server that holds only the
 * publishable key. It used to ask auth() first, which throws whenever the proxy did not run Clerk, and the Security
 * page then showed no rules at all.
 */
export async function GET() {
  return NextResponse.json(await passwordSettings(), { headers: { "cache-control": "private, no-store" } });
}
