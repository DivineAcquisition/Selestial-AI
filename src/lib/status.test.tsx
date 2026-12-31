import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import { StatusView } from "@/components/status/view";

import { backendSite, readStatus, statusFrom } from "./status";
import { watch } from "./watch";

const NOW = Date.UTC(2026, 11, 31, 15, 0);
const ALL_OK = { parts: { website: { state: "ok", since: null }, work: { state: "ok", since: null }, agents: { state: "ok", since: null }, texting: { state: "ok", since: null }, email: { state: "ok", since: null } } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const page = (status: ReturnType<typeof statusFrom>) => renderToStaticMarkup(<StatusView status={status} />).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the status page", () => {
  it("says everything is working only when every part said so", () => {
    expect(statusFrom(ALL_OK, NOW).overall).toBe("ok");
    expect(page(statusFrom(ALL_OK, NOW))).toContain("Selestial is working");
    // A part the backend left out, or named in a way this page doesn't know, is never called working.
    const partial = statusFrom({ parts: { ...ALL_OK.parts, texting: undefined, email: { state: "fine" } } }, NOW);
    expect(partial.overall).toBe("trouble");
    expect(partial.parts.filter((part) => part.state === "unknown").map((part) => part.id)).toEqual(["texting", "email"]);
  });

  it("names the part in trouble and what happens to what is waiting", () => {
    const words = page(statusFrom({ parts: { ...ALL_OK.parts, texting: { state: "trouble", since: NOW - 3_600_000 } } }, NOW));
    expect(words).toContain("Part of Selestial is having trouble");
    expect(words).toContain("Texts are waiting and will go out by themselves");
  });

  it("still answers when the backend doesn't: slow, broken, or with something else", async () => {
    for (const fetchImpl of [async () => { throw new Error("timed out"); }, async () => json({}, 503), async () => json({ parts: null }), async () => new Response("<html>")]) {
      const status = await readStatus("https://x.convex.site", { fetchImpl: fetchImpl as typeof fetch, now: NOW });
      expect(status.overall).toBe("down");
      expect(page(status)).toContain("Selestial isn't answering");
    }
    expect((await readStatus(null, { now: NOW })).overall).toBe("down");
  });

  it("finds the backend's address from its client address or its own domain, and never guesses one", () => {
    expect(backendSite("https://stoic-gazelle-731.convex.cloud")).toBe("https://stoic-gazelle-731.convex.site");
    expect(backendSite("https://api.selestial.io")).toBe("https://stoic-gazelle-731.convex.site");
    expect(backendSite("https://evil.example")).toBeNull();
    expect(backendSite(undefined)).toBeNull();
  });
});

describe("Vercel's look at the backend", () => {
  const HEARTBEAT = "https://pager.example/beat/abc";
  const look = async (health: () => Response, heartbeat: string | undefined = HEARTBEAT, beat: () => Response = () => json({})) => {
    const asked: string[] = [];
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await watch({ site: "https://x.convex.site", heartbeat, pause: async () => undefined, fetchImpl: (async (url: string) => (asked.push(url), url === HEARTBEAT ? beat() : health())) as typeof fetch });
    log.mockRestore();
    return { result, asked };
  };

  it("checks in with the paging service only while the backend is well", async () => {
    const well = await look(() => json({ ok: true }));
    expect(well.result).toEqual({ ok: true, problem: null, checkedIn: "yes" });
    expect(well.asked).toEqual(["https://x.convex.site/health", HEARTBEAT]);
    const ill = await look(() => json({ ok: false, reasons: ["checks_stale", "<script>"] }, 503));
    expect(ill.result).toEqual({ ok: false, problem: "checks_stale", checkedIn: "no" });
    expect(ill.asked).toEqual(["https://x.convex.site/health", "https://x.convex.site/health"]);
  });

  it("one dropped request is not an outage", async () => {
    let first = true;
    const { result } = await look(() => { if (first) { first = false; throw new Error("reset"); } return json({ ok: true }); });
    expect(result).toMatchObject({ ok: true, checkedIn: "yes" });
  });

  it("says when no paging service is set, or it didn't take the check-in", async () => {
    expect((await look(() => json({ ok: true }), "")).result.checkedIn).toBe("not_set");
    expect((await look(() => json({ ok: true }), "http://plain.example")).result.checkedIn).toBe("not_set");
    expect((await look(() => json({ ok: true }), HEARTBEAT, () => json({}, 500))).result.checkedIn).toBe("no");
  });
});
