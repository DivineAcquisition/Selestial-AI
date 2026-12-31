/**
 * @vitest-environment edge-runtime
 *
 * The website, watched from the backend (convex/siteWatch.ts), and what the public status page is told (GET /status).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";

const MINUTE = 60_000;
const run = (t: T) => t.mutation(internal.operations.runCheck, { check: "website" });
const open = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.kind === "website_down" && !row.resolvedAt));
const parts = async (t: T) => ((await (await t.fetch("/status", { method: "GET" })).json()) as { parts: Record<string, { state: string; since: number | null }> }).parts;

describe("the website, watched from the backend", () => {
  let status = 200;
  beforeEach(() => {
    status = 200;
    vi.useFakeTimers();
    vi.stubEnv("CONVEX_CLOUD_URL", "https://stoic-gazelle-731.convex.cloud");
    vi.stubEnv("APP_ORIGIN", "https://app.selestial.test");
    vi.stubEnv("LINK_ORIGIN", "https://link.selestial.test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const probe = async (t: T) => {
    await t.action(internal.siteWatch.probe, {});
    vi.setSystemTime(Date.now() + 5 * MINUTE);
  };

  it("one miss is not an outage; two are, critical, until it answers again", async () => {
    const t = start();
    await probe(t);
    status = 502;
    await probe(t);
    await run(t);
    expect(await open(t)).toEqual([]);
    await probe(t);
    await run(t);
    expect(await open(t)).toMatchObject([{ severity: "critical", state: "needs_staff", diagnostics: expect.stringContaining("app.selestial.test/login answered 502") }]);
    status = 200;
    await probe(t);
    await run(t);
    expect(await open(t)).toEqual([]);
  });

  it("asks nothing from a backend that isn't production", async () => {
    const t = start();
    for (const url of ["https://terrific-avocet-835.convex.cloud", ""]) {
      vi.stubEnv("CONVEX_CLOUD_URL", url);
      await probe(t);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("GET /status", () => {
  const incident = (t: T, fields: object) =>
    t.run((ctx) => ctx.db.insert("incidents", { key: `k${Math.random()}`, check: "provider_health", kind: "provider_paused", area: "communications", severity: "high", state: "waiting_provider", title: "Telnyx isn't answering: account 4411", impact: "i", nextAction: "n", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: Date.now() - 20 * MINUTE, lastSeenAt: Date.now(), lastCheckedAt: Date.now(), resolvedAt: 0, updatedAt: Date.now(), ...fields } as never));

  it("names the part an outage affects once it has lasted, and nothing about anyone", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await incident(t, { provider: "telnyx" });
    await incident(t, { provider: "resend", firstSeenAt: Date.now() - 2 * MINUTE });
    // One company's own problem, and Selestial's own bookkeeping, are not the public's.
    await incident(t, { kind: "mailbox_reconnect", companyId });
    await incident(t, { kind: "telnyx_balance_low", title: "Telnyx account has $12 left" });
    const answer = await parts(t);
    expect(Object.keys(answer).sort()).toEqual(["agents", "email", "texting", "website", "work"]);
    expect(answer.texting).toMatchObject({ state: "trouble", since: expect.any(Number) });
    expect([answer.email.state, answer.agents.state, answer.website.state]).toEqual(["ok", "ok", "ok"]);
    const said = JSON.stringify(answer);
    for (const secret of ["Telnyx", "telnyx", "Alpha", "$12", "4411", companyId]) expect(said).not.toContain(secret);
  });

  it("says scheduled work is late when the checks have stopped", async () => {
    const t = start();
    await t.run((ctx) => ctx.db.insert("monitorChecks", { check: "mailboxes", lastStartedAt: 1, lastFinishedAt: Date.now() - 6 * 60 * MINUTE }));
    expect((await parts(t)).work.state).toBe("trouble");
  });
});
