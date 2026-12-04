import { afterEach, describe, expect, it, vi } from "vitest";

import { addressFrom, AddressSearchError, checkSearch, classify, details, failureWords, googleSuggest, suggest } from "./address";

const c = (longText: string, types: string[], shortText = longText) => ({ longText, shortText, types });

describe("address search: Google's parts become Selestial's fields", () => {
  it("builds the street from number and route, takes the state's short form, and keeps the map location", () => {
    const picked = addressFrom(
      [c("1600", ["street_number"]), c("Amphitheatre Parkway", ["route"], "Amphitheatre Pkwy"), c("Mountain View", ["locality", "political"]), c("California", ["administrative_area_level_1", "political"], "CA"), c("United States", ["country", "political"], "US"), c("94043", ["postal_code"])],
      "abc",
      { latitude: 37.422, longitude: -122.084 },
    );
    expect(picked).toEqual({ line1: "1600 Amphitheatre Parkway", city: "Mountain View", region: "CA", postalCode: "94043", country: "US", placeId: "abc", lat: 37.422, lng: -122.084 });
  });

  it("puts a unit on line 2, and writes a bare unit number as a unit", () => {
    expect(addressFrom([c("10", ["street_number"]), c("Main St", ["route"]), c("4B", ["subpremise"]), c("Austin", ["locality"]), c("Texas", ["administrative_area_level_1"], "TX"), c("78701", ["postal_code"])], "p").line2).toBe("Unit 4B");
    expect(addressFrom([c("Apt 2", ["subpremise"]), c("Austin", ["locality"])], "p").line2).toBe("Apt 2");
  });

  it("falls back to a borough or town when there is no city, and adds the ZIP+4 when given", () => {
    const picked = addressFrom([c("5", ["street_number"]), c("Court St", ["route"]), c("Brooklyn", ["sublocality_level_1", "sublocality"]), c("New York", ["administrative_area_level_1"], "NY"), c("11201", ["postal_code"]), c("4022", ["postal_code_suffix"])], "p");
    expect(picked.city).toBe("Brooklyn");
    expect(picked.postalCode).toBe("11201-4022");
  });

  it("leaves the map location out rather than saving a wrong one", () => {
    expect(addressFrom([c("Austin", ["locality"])], "p", { latitude: Number.NaN, longitude: 1 })).not.toHaveProperty("lat");
    expect(addressFrom([c("Austin", ["locality"])], "p")).not.toHaveProperty("lng");
  });
});

describe("address search: Google's refusals are told apart", () => {
  const body = (status: string, message: string, reason?: string) => ({ error: { code: 403, status, message, details: reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] : [] } });

  it("names a website restriction that does not list this site, or an empty referrer", () => {
    expect(classify(403, body("PERMISSION_DENIED", "Requests from referer <empty> are blocked.", "API_KEY_HTTP_REFERRER_BLOCKED")).cause).toBe("referrer_blocked");
    expect(classify(403, body("PERMISSION_DENIED", "Requests from referer https://app.example.com/ are blocked.")).cause).toBe("referrer_blocked");
  });

  it("names Places API (New) switched off, a bad key, billing and quota", () => {
    expect(classify(403, body("PERMISSION_DENIED", "Places API (New) has not been used in project 123 before or it is disabled.", "SERVICE_DISABLED")).cause).toBe("api_disabled");
    expect(classify(403, body("PERMISSION_DENIED", "Requests to this API method are blocked.", "API_KEY_SERVICE_BLOCKED")).cause).toBe("api_disabled");
    expect(classify(400, body("INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", "API_KEY_INVALID")).cause).toBe("key_invalid");
    expect(classify(403, body("PERMISSION_DENIED", "This API method requires billing to be enabled.", "BILLING_DISABLED")).cause).toBe("billing");
    expect(classify(429, body("RESOURCE_EXHAUSTED", "Quota exceeded")).cause).toBe("quota");
    expect(classify(500, null).cause).toBe("unknown");
  });
});

describe("address search: requests", () => {
  const original = globalThis.fetch;
  const setKey = (key: string | undefined) => {
    if (key === undefined) delete process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    else process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY = key;
  };
  afterEach(() => {
    globalThis.fetch = original;
    setKey(undefined);
    vi.restoreAllMocks();
  });

  it("sends only the site's origin as the referrer, so link pages with no-referrer still satisfy a website-restricted key", async () => {
    setKey("test-key");
    const calls: RequestInit[] = [];
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: "p1", structuredFormat: { mainText: { text: "10 Main St" }, secondaryText: { text: "Austin, TX" } } } }] }), { status: 200 });
    }) as typeof fetch;
    const found = await suggest("10 Main", "s1");
    expect(found).toEqual([{ placeId: "p1", main: "10 Main St", secondary: "Austin, TX" }]);
    expect(calls[0]?.referrerPolicy).toBe("origin");
    expect(calls[0]?.credentials).toBe("omit");
  });

  it("turns Google's refusal into a classified error, and a dropped connection into a network error", async () => {
    setKey("test-key");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "Requests from referer <empty> are blocked.", details: [{ reason: "API_KEY_HTTP_REFERRER_BLOCKED" }] } }), { status: 403 })) as typeof fetch;
    await expect(suggest("10 Main", "s1")).rejects.toMatchObject({ cause: "referrer_blocked", status: 403 });
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await expect(details("p1", "s1")).rejects.toBeInstanceOf(AddressSearchError);
    await expect(details("p1", "s1")).rejects.toMatchObject({ cause: "network" });
  });

  it("reports a missing key instead of claiming search works", async () => {
    setKey(undefined);
    await expect(checkSearch()).resolves.toEqual({ state: "failing", cause: "not_configured", reason: null });
  });

  it("tries once more without the address-type filter when Google refuses the request itself, but not a refused key", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const bodies: Record<string, unknown>[] = [];
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      if (body.includedPrimaryTypes) return new Response(JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "Invalid included_primary_types." } }), { status: 400 });
      return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: "p1", text: { text: "10 Main St, Austin" } } }] }), { status: 200 });
    }) as typeof fetch;
    await expect(googleSuggest({ key: "k" }, "10 Main", "s1")).resolves.toEqual([{ placeId: "p1", main: "10 Main St, Austin", secondary: "" }]);
    expect(bodies.map((b) => Boolean(b.includedPrimaryTypes))).toEqual([true, false]);
    expect(bodies[1]?.includedRegionCodes).toEqual(["us"]);

    bodies.length = 0;
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] } }), { status: 400 });
    }) as typeof fetch;
    await expect(googleSuggest({ key: "k" }, "10 Main", "s1")).rejects.toMatchObject({ cause: "key_invalid" });
    expect(bodies).toHaveLength(1);
  });

  it("from the server, names the page's site as the Referer and sends the server's key", async () => {
    const calls: RequestInit[] = [];
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response(JSON.stringify({ suggestions: [] }), { status: 200 });
    }) as typeof fetch;
    await googleSuggest({ key: "server-key", server: { referer: "https://link.example.com/" } }, "10 Main", "s1");
    const headers = calls[0]?.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("server-key");
    expect(headers.Referer).toBe("https://link.example.com/");
    expect(calls[0]?.referrerPolicy).toBeUndefined();
  });

  it("names Google's own reason when Selestial doesn't recognize it", () => {
    expect(failureWords(new AddressSearchError("unknown", 403, "API_KEY_IP_ADDRESS_BLOCKED"))).toBe("Address suggestions are unavailable right now (code: API_KEY_IP_ADDRESS_BLOCKED). Type the address in full.");
    expect(failureWords(new AddressSearchError("unknown", 500, null))).toBe("Address suggestions are unavailable right now (code: HTTP 500). Type the address in full.");
    expect(failureWords(new AddressSearchError("referrer_blocked", 403, "API_KEY_HTTP_REFERRER_BLOCKED"))).toContain("blocked for this site");
    expect(failureWords(new Error("boom"))).toBe("Address suggestions are unavailable right now (code: Error). Type the address in full.");
    expect(failureWords("boom")).toBe("Address suggestions are unavailable right now. Type the address in full.");
  });

  it("in a browser, asks Selestial's server first, and uses the browser key once the server says it has none", async () => {
    setKey("browser-key");
    vi.stubGlobal("window", {});
    try {
      const urls: string[] = [];
      let serverHasKey = true;
      globalThis.fetch = vi.fn(async (url: unknown) => {
        urls.push(String(url));
        if (String(url) === "/api/address") return serverHasKey ? new Response(JSON.stringify({ suggestions: [{ placeId: "s1", main: "1 Server St", secondary: "Austin, TX, USA" }] }), { status: 200 }) : new Response(JSON.stringify({ error: { cause: "not_configured", reason: null } }), { status: 503 });
        return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: "b1", text: { text: "1 Browser St" } } }] }), { status: 200 });
      }) as typeof fetch;
      await expect(suggest("1 Ser", "session-1")).resolves.toEqual([{ placeId: "s1", main: "1 Server St", secondary: "Austin, TX, USA" }]);
      expect(urls).toEqual(["/api/address"]);
      serverHasKey = false;
      await expect(suggest("1 Bro", "session-1")).resolves.toEqual([{ placeId: "b1", main: "1 Browser St", secondary: "" }]);
      expect(urls.slice(1)).toEqual(["/api/address", "https://places.googleapis.com/v1/places:autocomplete"]);
      // From then on the server is not asked again.
      await suggest("1 Bro", "session-1");
      expect(urls.slice(3)).toEqual(["https://places.googleapis.com/v1/places:autocomplete"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("asks Google from the browser when Selestial's server answers with something other than an address answer, but not after Google's own refusal", async () => {
    setKey("browser-key");
    vi.stubGlobal("window", {});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.resetModules();
    const fresh = await import("./address");
    try {
      const urls: string[] = [];
      let server: Response = new Response("<html>Not found</html>", { status: 404 });
      globalThis.fetch = vi.fn(async (url: unknown) => {
        urls.push(String(url));
        if (String(url) === "/api/address") return server;
        return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: "b1", text: { text: "1 Browser St" } } }] }), { status: 200 });
      }) as typeof fetch;
      await expect(fresh.suggest("1 Bro", "session-1")).resolves.toEqual([{ placeId: "b1", main: "1 Browser St", secondary: "" }]);
      expect(urls).toEqual(["/api/address", "https://places.googleapis.com/v1/places:autocomplete"]);
      server = new Response(JSON.stringify({ error: { cause: "api_disabled", reason: "SERVICE_DISABLED" } }), { status: 502 });
      await expect(fresh.suggest("1 Bro", "session-1")).rejects.toMatchObject({ cause: "api_disabled", reason: "SERVICE_DISABLED" });
      expect(urls.slice(2)).toEqual(["/api/address"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
