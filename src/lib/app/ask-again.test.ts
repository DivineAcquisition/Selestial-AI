import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { mayPass } from "./ask-again";

/** That the page really loads again is tried against the real backend, in tests/trial-owner/day.ts. */
describe("what a page asks again by itself", () => {
  it("is a read the backend couldn't answer just now", () => {
    expect(mayPass(new Error("[CONVEX Q(agentChat:unread)] [Request ID: 1] Server Error\nFunction execution timed out (maximum duration: 1s)"))).toBe(true);
    expect(mayPass(new Error("[CONVEX Q(billing:entitlements)] [Request ID: 1] Server Error\n  Called by client"))).toBe(true);
  });

  it("is never a write, a refusal, a wrong address or a fault in the page itself", () => {
    for (const error of [
      new Error("[CONVEX M(bookings:create)] [Request ID: 1] Server Error"),
      new ConvexError({ code: "not_found", message: "Not found." }),
      Object.assign(new Error("[CONVEX Q(clients:get)] [Request ID: 1] Server Error"), { data: { code: "not_allowed" } }),
      new Error("[CONVEX Q(clients:get)] [Request ID: 1] Server Error\nArgumentValidationError: Value does not match validator."),
      new TypeError("x is undefined"),
      null,
      "text",
    ]) expect(mayPass(error), String(error)).toBe(false);
  });
});
