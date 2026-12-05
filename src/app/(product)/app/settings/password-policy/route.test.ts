/** The password rules route answers "not signed in", never a crash, when Clerk did not run for the request. */
import { describe, expect, it, vi } from "vitest";

let session: () => Promise<{ userId: string | null }> = async () => ({ userId: null });
vi.mock("@clerk/nextjs/server", () => ({ auth: () => session() }));

const { GET } = await import("./route");

describe("password policy route", () => {
  it("answers 401 when the proxy did not run Clerk (auth() throws)", async () => {
    session = async () => {
      throw new Error("Clerk: auth() was called but Clerk can't detect usage of clerkMiddleware().");
    };
    const response = await GET();
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("answers 401 when nobody is signed in", async () => {
    session = async () => ({ userId: null });
    expect((await GET()).status).toBe(401);
  });
});
