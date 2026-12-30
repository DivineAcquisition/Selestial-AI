import { describe, expect, it } from "vitest";
import { protectPrivateLink } from "./private-links";

describe("private links", () => {
  it.each(["/invite/secret", "/login?next=/invite/secret", "/g/unsubscribe", "/n/unsubscribe", "/p/unsubscribe",
    "/app/founding?claim=secret", "/demo", "/demo?cid=abc12345", "/demo/confirmed", "/demo/confirmation", "/c/job/secret", "/app/settings?setup_intent_client_secret=secret",
    "/app/settings?payment_intent_client_secret=secret", "/oauth/google/callback?code=secret"])("covers %s even on a redirect", (path) => {
    const url = new URL(path, "https://site.example");
    const response = new Response(null, { status: 307, headers: { location: "/app" } });
    expect(protectPrivateLink(url, response)).toBe(response);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expect(response.headers.get("location")).toBe("/app");
  });

  it("keeps public pages cacheable", () => {
    const response = new Response(null, { headers: { "cache-control": "public" } });
    protectPrivateLink(new URL("https://site.example/recruiter?utm_source=meta"), response);
    expect(response.headers.get("cache-control")).toBe("public");
    expect(response.headers.has("x-robots-tag")).toBe(false);
  });
});
