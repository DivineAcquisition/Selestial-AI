import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const ask = (authorization?: string) => GET(new Request("https://x.vercel.app/api/watch", { headers: authorization ? { authorization } : {} }));

describe("GET /api/watch", () => {
  const asked = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
  beforeEach(() => {
    asked.mockClear();
    vi.stubGlobal("fetch", asked);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("CRON_SECRET", "a-long-secret");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example-test-123.convex.cloud");
    vi.stubEnv("UPTIME_HEARTBEAT_URL", "https://pager.example/beat");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("answers Vercel's schedule and nobody else", async () => {
    for (const header of [undefined, "Bearer wrong", "a-long-secret"]) expect((await ask(header)).status).toBe(401);
    expect(asked).not.toHaveBeenCalled();
    const response = await ask("Bearer a-long-secret");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, problem: null, checkedIn: "yes" });
  });

  it("does nothing on a preview, on the demo, or before its secret is set", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await (await ask("Bearer a-long-secret")).json()).toEqual({ skipped: "not_production" });
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_PRESENTER_DEMO", "on");
    expect(await (await ask("Bearer a-long-secret")).json()).toEqual({ skipped: "not_production" });
    vi.stubEnv("NEXT_PUBLIC_PRESENTER_DEMO", "");
    vi.stubEnv("CRON_SECRET", "");
    expect(await (await ask("Bearer ")).json()).toEqual({ skipped: "no_cron_secret" });
    expect(asked).not.toHaveBeenCalled();
  });
});
