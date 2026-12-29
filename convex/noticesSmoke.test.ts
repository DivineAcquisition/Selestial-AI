// @vitest-environment edge-runtime
/** The notices' sandbox check, run here, and where it refuses to run (./noticesSmoke.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { start } from "../tests/harness";
import { internal } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";
import { smokeRefusals } from "./noticesSmoke";

const SANDBOX = { SANDBOX: "on", SANDBOX_DEPLOYMENT: "quiet-otter-1", CONVEX_CLOUD_URL: "https://quiet-otter-1.convex.cloud" };

describe("the notices smoke check", () => {
  beforeEach(() => {
    vi.stubEnv("ACTION_LINK_SECRET", "test-only-secret-for-action-links-0123456789");
    mockEmails.length = 0;
    mockOutbox.length = 0;
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(["", "on"])("passes on this machine with VISIT_NOTICES=%j, sends nothing and leaves nothing", async (released) => {
    vi.stubEnv("VISIT_NOTICES", released);
    const t = start();
    const result = await t.action(internal.noticesSmoke.run, {});
    expect(result.checks.filter((row) => !row.ok)).toEqual([]);
    expect(result).toMatchObject({ ok: true, backend: "this machine" });
    expect(result.checks).toHaveLength(8);
    expect(mockEmails.length + mockOutbox.length).toBe(0);
    await t.run(async (ctx) => {
      for (const table of ["companies", "messages", "noticeObligations", "tasks", "customers", "jobs"] as const) expect(await ctx.db.query(table).collect(), table).toEqual([]);
    });
  });

  it("doesn't exist on production, the demo or an unnamed backend, and refuses a sandbox something could leave", async () => {
    const t = start();
    for (const env of [{ CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", SANDBOX: "on", SANDBOX_DEPLOYMENT: "stoic-gazelle-731" }, { CONVEX_CLOUD_URL: "https://some-other-2.convex.cloud" }]) {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      await expect(t.action(internal.noticesSmoke.run, {})).rejects.toThrow(/Not found/);
      await expect(t.mutation(internal.noticesSmoke.act, {})).rejects.toThrow(/Not found/);
      vi.unstubAllEnvs();
    }
    for (const [key, value] of Object.entries({ ...SANDBOX, SANDBOX_ALLOWED_HOSTS: "api.example.com", TEST_RECIPIENTS: "someone@example.com, +15125550100", MOVED_TO: "https://other-place-3.convex.site" })) vi.stubEnv(key, value);
    const result = await t.action(internal.noticesSmoke.run, {});
    expect(result.ok).toBe(false);
    expect(result.refusals).toHaveLength(3);
    // Counts, never what is listed.
    expect(JSON.stringify(result)).not.toMatch(/api\.example\.com|someone@|5550100|other-place/);
    expect(smokeRefusals(SANDBOX)).toEqual([]);
  });
});
