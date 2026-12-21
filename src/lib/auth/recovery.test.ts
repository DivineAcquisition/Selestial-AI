import { describe, expect, it } from "vitest";

import { AUTO_RECOVERY_WINDOW_MS, mayRecoverAutomatically, returnTo } from "./recovery";

function memory() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

describe("returning after sign-in", () => {
  it("keeps the query of a checkout or onboarding return", () => {
    expect(returnTo("/app/settings", "?billing=returned&purchase=bi_123")).toBe("/app/settings?billing=returned&purchase=bi_123");
    expect(returnTo("/app/recruiter-start", "?company=abc&checkout=done")).toBe("/app/recruiter-start?company=abc&checkout=done");
    // The setup email's link to one agreement, in its own company, survives signing in.
    expect(returnTo("/app/agreements/k57abc", "?company=j97def")).toBe("/app/agreements/k57abc?company=j97def");
  });

  it("never returns somewhere outside the app, and drops a query too long to keep", () => {
    expect(returnTo("//evil.example", "")).toBeNull();
    expect(returnTo("/app/settings", `?x=${"a".repeat(600)}`)).toBe("/app/settings");
  });
});

describe("automatic recovery of a session the record didn't accept", () => {
  it("tries once by itself, then leaves it to the person until the window passes", () => {
    const store = memory();
    expect(mayRecoverAutomatically(store, 1_000)).toBe(true);
    expect(mayRecoverAutomatically(store, 2_000)).toBe(false);
    expect(mayRecoverAutomatically(store, 1_000 + AUTO_RECOVERY_WINDOW_MS)).toBe(true);
  });

  it("never tries when the tab can't remember the attempt", () => {
    expect(mayRecoverAutomatically(null, 1_000)).toBe(false);
    const broken = { getItem: () => null, setItem: () => { throw new Error("blocked"); } };
    expect(mayRecoverAutomatically(broken, 1_000)).toBe(false);
    const forgetful = { getItem: () => null, setItem: () => undefined };
    expect(mayRecoverAutomatically(forgetful, 1_000)).toBe(false);
  });
});
