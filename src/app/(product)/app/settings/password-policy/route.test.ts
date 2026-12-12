/** The password rules route answers with the public rules whether or not a session could be read. */
import { describe, expect, it, vi } from "vitest";

let rules: unknown = { min_length: 10, require_numbers: true };
vi.mock("@/lib/auth/policy.server", () => ({ passwordSettings: async () => rules }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: () => {
    throw new Error("Clerk: auth() was called but Clerk can't detect usage of clerkMiddleware().");
  },
}));

const { GET } = await import("./route");

describe("password policy route", () => {
  it("answers the public rules without a session", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ min_length: 10, require_numbers: true });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("answers null when the sign-in service's settings can't be read", async () => {
    rules = null;
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });
});
