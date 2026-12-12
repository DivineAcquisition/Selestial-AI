import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { coalescedRefresh, resetBillingRefreshForTests } from "./use-billing-refresh";

describe("the shared billing refresh (Finding 02)", () => {
  beforeEach(() => resetBillingRefreshForTests());

  it("shares one request in flight between screens, and keeps a gap between requests", async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const send = () => {
      calls += 1;
      return new Promise<void>((resolve) => (release = resolve));
    };
    const a = coalescedRefresh("c1", send);
    const b = coalescedRefresh("c1", send);
    expect(calls).toBe(1);
    release();
    expect(await a).toBe("asked");
    expect(await b).toBe("asked");
    expect(await coalescedRefresh("c1", send)).toBe("recent");
    expect(calls).toBe(1);
    // Another company is its own.
    const c = coalescedRefresh("c2", send);
    release();
    expect(await c).toBe("asked");
    // A person pressing "Check again" goes past the gap.
    const forced = coalescedRefresh("c1", send, { force: true });
    release();
    expect(await forced).toBe("asked");
    expect(calls).toBe(3);
  });

  it("treats the server's rate limit as just-read, and shows every other failure", async () => {
    const onProblem = vi.fn();
    expect(await coalescedRefresh("c1", () => Promise.reject(new ConvexError({ code: "limit", message: "Refreshed a moment ago." })), { onProblem })).toBe("recent");
    expect(onProblem).toHaveBeenLastCalledWith(null);
    expect(await coalescedRefresh("c2", () => Promise.reject(new Error("Failed to fetch")), { onProblem })).toBe("failed");
    expect(onProblem).toHaveBeenLastCalledWith(expect.stringMatching(/couldn't be reached/));
  });
});
