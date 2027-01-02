/**
 * The one thing the mobile app reads before anyone signs in: which sign-in issuers this backend accepts and what kind of
 * backend it is, so a build pointed at the wrong backend stops with a clear message (mobile/src/lib/env.ts). Public facts:
 * the issuer is in every session token and the web app's public settings; no company, person or secret. While the app is off
 * here (MOBILE_APP), it says only that.
 */
import { publicQuery } from "./lib/builders";
import { mobileAppOn } from "./lib/mobile/switch";
import { internalEnvironment } from "./lib/presenter/identity";

export const environment = publicQuery({
  args: {},
  handler: async () => {
    if (!mobileAppOn()) return { on: false as const, issuers: [] as string[], kind: "standard" as const, contract: 1 };
    const issuers = (process.env.CLERK_JWT_ISSUER_DOMAIN ?? "")
      .split(",")
      .map((value) => value.trim().replace(/\/$/, ""))
      .filter((value) => value && value !== "none");
    const env = internalEnvironment();
    return { on: true as const, issuers, kind: env.kind === "off" ? ("standard" as const) : env.kind, contract: 1 };
  },
});
