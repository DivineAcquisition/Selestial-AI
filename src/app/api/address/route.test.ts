/**
 * Selestial's server-side address search: only for Selestial's own pages, only with the server's key, only
 * well-formed questions, and only what the address fields need in the answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

/** The backend's answer about limits, as the web server receives it (convex/rateLimits.ts allowAddressSearch). */
const backend = vi.hoisted(() => ({ answer: vi.fn(), calls: [] as { url: string; args: Record<string, unknown> }[] }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    constructor(private url: string) {}
    mutation(_ref: unknown, args: Record<string, unknown>) {
      backend.calls.push({ url: this.url, args });
      return backend.answer();
    }
  },
}));

const original = globalThis.fetch;
const ask = (body: unknown, headers: Record<string, string> = { "sec-fetch-site": "same-origin", origin: "https://link.example.com", "x-real-ip": "203.0.113.7" }) =>
  POST(new Request("https://link.example.com/api/address", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

describe("server address search", () => {
  beforeEach(() => {
    process.env.GOOGLE_PLACE_API = "server-key";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    globalThis.fetch = original;
    delete process.env.GOOGLE_PLACE_API;
    vi.restoreAllMocks();
  });

  it("answers with suggestions and the picked address, asking Google with the server key and the page's site", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).includes(":autocomplete")) return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: "place-1", structuredFormat: { mainText: { text: "500 E 4th St" }, secondaryText: { text: "Austin, TX, USA" } } } }] }));
      return new Response(JSON.stringify({ id: "place-1", location: { latitude: 30.27, longitude: -97.74 }, addressComponents: [{ longText: "500", types: ["street_number"] }, { longText: "East 4th Street", types: ["route"] }, { longText: "Austin", types: ["locality"] }, { longText: "Texas", shortText: "TX", types: ["administrative_area_level_1"] }, { longText: "78701", types: ["postal_code"] }] }));
    }) as typeof fetch;

    const suggested = await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" });
    expect(suggested.status).toBe(200);
    expect(await suggested.json()).toEqual({ suggestions: [{ placeId: "place-1", main: "500 E 4th St", secondary: "Austin, TX, USA" }] });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("server-key");
    expect(headers.Referer).toBe("https://link.example.com/");
    expect(suggested.headers.get("cache-control")).toBe("no-store");

    const picked = await ask({ kind: "details", placeId: "place-1", session: "session-0001" });
    expect(await picked.json()).toEqual({ address: { line1: "500 East 4th Street", city: "Austin", region: "TX", postalCode: "78701", placeId: "place-1", lat: 30.27, lng: -97.74 } });
    expect(calls[1]!.url).toBe("https://places.googleapis.com/v1/places/place-1?sessionToken=session-0001");
  });

  it("says it has no key of its own, so the browser uses its key", async () => {
    delete process.env.GOOGLE_PLACE_API;
    const answer = await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" });
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ error: { cause: "not_configured", reason: null } });
  });

  it("refuses requests from other sites and malformed questions, without asking Google", async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    expect((await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" }, { origin: "https://evil.example", host: "link.example.com" })).status).toBe(403);
    expect((await ask({ kind: "suggest", input: "500 E 4th", session: "bad token!" })).status).toBe(400);
    expect((await ask({ kind: "details", placeId: "../../secrets", session: "session-0001" })).status).toBe(400);
    expect((await ask({ kind: "other", session: "session-0001" })).status).toBe(400);
    expect(await (await ask({ kind: "suggest", input: "50", session: "session-0001" })).json()).toEqual({ suggestions: [] });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("passes Google's refusal on as its cause and reason, never Google's whole answer", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { code: 403, status: "PERMISSION_DENIED", message: "Places API (New) has not been used in project 123 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } }), { status: 403 })) as typeof fetch;
    const answer = await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" });
    expect(answer.status).toBe(502);
    expect(await answer.json()).toEqual({ error: { cause: "api_disabled", reason: "SERVICE_DISABLED" } });
  });

  it("limits how fast one visitor can ask", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ suggestions: [] }))) as typeof fetch;
    const headers = { "sec-fetch-site": "same-origin", origin: "https://link.example.com", "x-real-ip": "198.51.100.99" };
    const statuses: number[] = [];
    for (let i = 0; i < 95; i += 1) statuses.push((await ask({ kind: "suggest", input: `500 E 4th ${i}`, session: "session-0001" }, headers)).status);
    expect(statuses.slice(0, 90).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  describe("with the backend keeping the limits", () => {
    beforeEach(() => {
      vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example-test-123.convex.cloud");
      vi.stubEnv("PUBLIC_FORM_SECRET", "form-secret");
      backend.calls.length = 0;
      backend.answer.mockReset();
      globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ suggestions: [] }))) as typeof fetch;
    });
    afterEach(() => vi.unstubAllEnvs());

    it("asks the backend before asking Google, with a hash of the visitor's address and never the address", async () => {
      backend.answer.mockResolvedValue({ ok: true });
      expect((await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" })).status).toBe(200);
      expect(backend.calls).toHaveLength(1);
      expect(backend.calls[0]!.args).toEqual({ visitorKey: expect.stringMatching(/^[0-9a-f]{32}$/), secret: "form-secret" });
      expect(JSON.stringify(backend.calls)).not.toContain("203.0.113.7");
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it("refuses without asking Google when the backend says the visitor or everyone is over the limit", async () => {
      for (const reason of ["visitor", "everyone"]) {
        backend.answer.mockResolvedValueOnce({ ok: false, reason });
        const answer = await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" });
        expect(answer.status).toBe(429);
        expect(await answer.json()).toEqual({ error: { cause: "quota", reason: "SELESTIAL_RATE_LIMIT" } });
      }
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it("doesn't count malformed or too-short questions, which never reach Google", async () => {
      await ask({ kind: "suggest", input: "50", session: "session-0001" });
      await ask({ kind: "details", placeId: "../../secrets", session: "session-0001" });
      expect(backend.calls).toHaveLength(0);
    });

    it("keeps working on this server's own count when the backend can't answer", async () => {
      backend.answer.mockRejectedValue(new Error("backend down"));
      expect((await ask({ kind: "suggest", input: "500 E 4th", session: "session-0001" }, { "sec-fetch-site": "same-origin", "x-real-ip": "192.0.2.50" })).status).toBe(200);
      expect(console.warn).toHaveBeenCalled();
    });
  });
});
