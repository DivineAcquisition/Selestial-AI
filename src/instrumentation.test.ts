import { expect, it, vi } from "vitest";
import { onRequestError } from "./instrumentation";
import { failureReference } from "./lib/app/failure-reference";

it("links a server failure to support without logging contact, token or route details", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const error = Object.assign(new Error("private"), { digest: "2037645421" });
    onRequestError(error, { path: "/c/pay/private?token=private", headers: { cookie: "private" }, method: "GET" },
      { routePath: "/c/pay/private", routeType: "render" } as Parameters<typeof onRequestError>[2]);
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({ event: "selestial.request_failed", area: "c", reference: "S-2037645421", operation: "render" });
    expect(failureReference({ digest: "private" })).toBeNull();
    expect(failureReference({ get digest() { throw Error("private"); } })).toBeNull();
  } finally {
    log.mockRestore();
  }
});
