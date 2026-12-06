import { describe, expect, it } from "vitest";

import { judge, probe } from "./uptime-probe.mjs";

const health = { name: "Backend health", url: "https://x/health", expect: "health" };
const page = { name: "Public site", url: "https://x/", expect: "page" };

describe("the outside monitor's probe", () => {
  it("accepts only a healthy health record and a working page", () => {
    expect(judge(health, 200, '{"ok":true}')).toBeNull();
    expect(judge(health, 503, '{"ok":false,"reasons":["checks_stale"]}')).toBe("answered 503");
    expect(judge(health, 200, '{"ok":false,"reasons":["checks_stale"]}')).toMatch(/checks_stale/);
    expect(judge(health, 200, "<html>")).toMatch(/not the health record/);
    expect(judge(page, 500, "")).toBe("answered 500");
    expect(judge({ ...page, expect: "reachable" }, 307, "")).toBeNull();
  });

  it("tries twice before calling an outage, and says which target failed", async () => {
    let calls = 0;
    const flaky = async () => (++calls === 1 ? Promise.reject(new Error("reset")) : new Response('{"ok":true}', { status: 200 }));
    expect(await probe([health], { fetchImpl: flaky, pause: async () => {} })).toEqual({ ok: true, summary: "ok Backend health: fine" });
    const down = async () => new Response("", { status: 502 });
    const result = await probe([health, page], { fetchImpl: down, pause: async () => {} });
    expect(result.ok).toBe(false);
    expect(result.summary).toBe("FAIL Backend health: answered 502; FAIL Public site: answered 502");
  });
});
