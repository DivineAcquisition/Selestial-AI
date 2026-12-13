import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { cleanArea, FAILURE_KINDS, FAILURE_RULES, parseFingerprint, routePattern } from "../../../convex/lib/failures";
import { failureReport, REPORT_GAP_MS, shouldReport } from "./report-failure";
import { failureKind } from "./request-error";

const refusal = (code: string) => new ConvexError({ code, message: "words that are never sent" });

describe("what kind of failure it was (Batch 04)", () => {
  it("reads the server's code first, and only recognizes a lost connection or a server error by its words", () => {
    expect(failureKind(refusal("limit"))).toBe("limit");
    expect(failureKind(refusal("gone"))).toBe("not_found");
    expect(failureKind(refusal("billing_locked"))).toBe("plan");
    expect(failureKind(new TypeError("Failed to fetch"))).toBe("network");
    expect(failureKind(new Error("[CONVEX M(inbox:markRead)] [Request ID: 1] Server Error"))).toBe("server");
    expect(failureKind(new Error("Something odd"))).toBe("unknown");
    expect(failureKind("not even an error")).toBe("unknown");
  });

  it("gives every kind a rule, and retries only what can be retried", () => {
    for (const kind of FAILURE_KINDS) expect(FAILURE_RULES[kind]).toBeDefined();
    expect(FAILURE_RULES.invalid.retry).toBe("never");
    expect(FAILURE_RULES.network.retry).toBe("now");
  });
});

describe("routes and areas carry nothing personal", () => {
  it("replaces ids, tokens, numbers and emails, and drops the query and fragment", () => {
    expect(routePattern("/app/customers/k17abc123def456ghi789/edit?tab=1#notes")).toBe("/app/customers/:id/edit");
    expect(routePattern("/pay/7f3a9c1e-2b4d-4e8f-9a0b-1c2d3e4f5a6b")).toBe("/pay/:id");
    expect(routePattern("/app/people/dana@example.com")).toBe("/app/people/:id");
    expect(routePattern("/app/settings/billing")).toBe("/app/settings/billing");
    expect(routePattern("no-leading-slash")).toBe("/");
  });

  it("accepts only plain dotted area names", () => {
    expect(cleanArea("Billing.Refresh")).toBe("billing.refresh");
    expect(cleanArea("billing refresh")).toBeNull();
    expect(cleanArea("x")).toBeNull();
    expect(parseFingerprint("inbox.read|server|/app/inbox")).toEqual({ area: "inbox.read", kind: "server", route: "/app/inbox" });
    expect(parseFingerprint("inbox.read|bogus|/app/inbox")).toBeNull();
  });
});

describe("reporting a background failure (audit finding 07)", () => {
  it("sends only the service's own faults and lost connections, never a refusal working as intended", () => {
    const sent = new Map<string, number>();
    expect(failureReport(refusal("limit"), "inbox.read", "/app/inbox", 0, sent)).toBeNull();
    expect(failureReport(refusal("not_allowed"), "inbox.read", "/app/inbox", 0, sent)).toBeNull();
    expect(failureReport(new Error("Server Error"), "inbox.read", "/app/inbox/k17abc123", 0, sent)).toEqual({ area: "inbox.read", kind: "server", route: "/app/inbox/:id" });
    expect(failureReport(new Error("Server Error"), "Bad Area", "/app/inbox", 0, sent)).toBeNull();
  });

  it("sends the same failure once in five minutes from one tab", () => {
    const sent = new Map<string, number>();
    expect(shouldReport("a|server|/x", 0, sent)).toBe(true);
    expect(shouldReport("a|server|/x", REPORT_GAP_MS - 1, sent)).toBe(false);
    expect(shouldReport("b|server|/x", 1, sent)).toBe(true);
    expect(shouldReport("a|server|/x", REPORT_GAP_MS, sent)).toBe(true);
  });

  it("remembers a bounded number of failures", () => {
    const sent = new Map<string, number>();
    for (let i = 0; i < 250; i += 1) shouldReport(`a${i}|server|/x`, i, sent);
    expect(sent.size).toBe(200);
    expect(sent.has("a0|server|/x")).toBe(false);
  });
});
