/**
 * Who Launch ads is open for, from one deployment setting (docs/marketing/07-launch.md, "Release switches"):
 *
 *  - AD_LAUNCHES=on                   every company with Marketing;
 *  - AD_LAUNCHES=test:<company id>    one company, for a test run: Google Search only, and only in an ad account Google
 *                                     itself reports as a test account, whose ads never show and never cost anything;
 *  - anything else                    nobody.
 *
 * A setting that can't be read exactly opens nothing.
 */
type Env = Record<string, string | undefined>;
export type LaunchMode = "open" | "test" | "closed";

export function launchMode(companyId: string, env: Env = process.env): LaunchMode {
  const value = env.AD_LAUNCHES?.trim() ?? "";
  if (value.toLowerCase() === "on") return "open";
  const named = /^test:(.*)$/i.exec(value)?.[1].trim();
  return named && named === companyId ? "test" : "closed";
}

/** What a test run says when an account isn't, or isn't yet known to be, one of Google's test accounts. */
export const TEST_RUN = {
  meta: "This is a test run, on Google Search only. Facebook and Instagram ads aren't part of it.",
  real: "This is a test run, and this isn't a Google Ads test account. Choose a test account.",
  unknown: "This is a test run, and Google hasn't confirmed yet that this is a test account. Check it again in a moment.",
} as const;
