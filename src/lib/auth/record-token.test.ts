import { describe, expect, it, vi } from "vitest";

import { recordToken, sessionTokenServesRecord, unverifiedClaims } from "./record-token";

const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
// The shape the development instance issued on December 6, 2026 after its session claims were set.
const FULL = { aud: "convex", email: "ana+clerk_test@example.com", email_verified: true, name: "Ana Núñez", fva: [3, -1], sid: "sess_1", sub: "user_1" };

describe("choosing the token the record is sent", () => {
  it("reads claims, including non-ASCII names", () => {
    expect(unverifiedClaims(jwt(FULL))).toMatchObject({ name: "Ana Núñez" });
    expect(unverifiedClaims("not-a-jwt")).toBeNull();
    expect(unverifiedClaims(null)).toBeNull();
  });

  it("uses the session token only when it carries the audience, email, confirmation, fva and session id", () => {
    expect(sessionTokenServesRecord(jwt(FULL))).toBe(true);
    for (const key of ["aud", "email", "email_verified", "fva", "sid"]) {
      const rest: Record<string, unknown> = { ...FULL };
      delete rest[key];
      expect(sessionTokenServesRecord(jwt(rest)), key).toBe(false);
    }
    expect(sessionTokenServesRecord(jwt({ ...FULL, aud: ["other", "convex"] }))).toBe(true);
    expect(sessionTokenServesRecord(jwt({ ...FULL, aud: "other" }))).toBe(false);
  });

  it("falls back to the template when the session token does not serve", async () => {
    const plain = jwt({ aud: "convex", fva: [1, -1], sub: "user_1" });
    const getToken = vi.fn(async (options?: { template?: string }) => (options?.template ? "template-token" : plain));
    expect(await recordToken(getToken, true)).toBe("template-token");
    expect(getToken).toHaveBeenLastCalledWith({ template: "convex", skipCache: true });
    const full = jwt(FULL);
    expect(await recordToken(async () => full, false)).toBe(full);
  });
});
