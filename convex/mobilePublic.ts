/**
 * The one thing the mobile app reads before anyone signs in: which sign-in issuers this backend accepts and what kind of
 * backend it is, so a build pointed at the wrong backend stops with a clear message (mobile/src/lib/env.ts). Public facts:
 * the issuer is in every session token and the web app's public settings; no company, person or secret.
 */
import { publicQuery } from "./lib/builders";
import { internalEnvironment } from "./lib/presenter/identity";

export const environment = publicQuery({
  args: {},
  handler: async () => {
    const issuers = (process.env.CLERK_JWT_ISSUER_DOMAIN ?? "")
      .split(",")
      .map((value) => value.trim().replace(/\/$/, ""))
      .filter((value) => value && value !== "none");
    const env = internalEnvironment();
    return { issuers, kind: env.kind === "off" ? ("standard" as const) : env.kind, contract: 1 };
  },
});
