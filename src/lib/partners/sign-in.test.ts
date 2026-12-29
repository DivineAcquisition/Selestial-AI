import { describe, expect, it } from "vitest";

import { partnerSignIn } from "./sign-in";

describe("signing in to the partner portal", () => {
  it.each([
    ["/dashboard", "", "/login?next=%2Fpartners%2Fdashboard"],
    ["/partners/earnings", "", "/login?next=%2Fpartners%2Fearnings"],
    ["/payouts/setup/return", "?a=1", "/login?next=%2Fpartners%2Fpayouts%2Fsetup%2Freturn%3Fa%3D1"],
    ["/onboarding", "", "/signup?next=%2Fpartners%2Fonboarding"],
    ["/partners/onboarding", "", "/signup?next=%2Fpartners%2Fonboarding"],
  ])("from %s%s goes to %s", (shown, search, to) => {
    expect(partnerSignIn(shown, search)).toBe(to);
  });
});
