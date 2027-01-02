import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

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

const body = { cid: "abcd1234", intervals: [{ start: 0, end: 20 }] };
const ask = (payload: unknown, headers: Record<string, string> = { "sec-fetch-site": "same-origin", origin: "https://www.example.test", "x-real-ip": "203.0.113.7" }, raw?: string) =>
  POST(
    new Request("https://www.example.test/api/demo-video/progress", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: raw ?? JSON.stringify(payload),
    }),
  );

describe("demo video progress route", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example-test-123.convex.cloud");
    vi.stubEnv("PUBLIC_FORM_SECRET", "form-secret");
    backend.calls.length = 0;
    backend.answer.mockReset();
    backend.answer.mockResolvedValue({ ok: true, recorded: true });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("records progress for a same-origin request and never returns contact data", async () => {
    const answer = await ask(body);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ ok: true });
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]!.args).toMatchObject({ cid: "abcd1234", secret: "form-secret" });
    expect(backend.calls[0]!.args.visitorKey).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(backend.calls)).not.toContain("203.0.113.7");
  });

  it("accepts a text/plain beacon body", async () => {
    const answer = await ask(null, { "sec-fetch-site": "same-origin", "content-type": "text/plain" }, JSON.stringify(body));
    expect(answer.status).toBe(200);
  });

  it("refuses other sites, bad ids and extra fields without calling the backend", async () => {
    expect((await ask(body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await ask({ cid: "{{contact.id}}", intervals: [{ start: 0, end: 2 }] })).status).toBe(400);
    expect((await ask({ ...body, tags: ["demo-video-100"] })).status).toBe(400);
    expect(backend.calls).toHaveLength(0);
  });

  it("fails closed when the backend is missing or over the limit", async () => {
    vi.stubEnv("PUBLIC_FORM_SECRET", "");
    expect((await ask(body)).status).toBe(503);
    vi.stubEnv("PUBLIC_FORM_SECRET", "form-secret");
    backend.answer.mockResolvedValue({ ok: false, reason: "limited" });
    expect((await ask(body)).status).toBe(429);
    backend.answer.mockRejectedValue(new Error("down"));
    expect((await ask(body)).status).toBe(503);
  });
});
