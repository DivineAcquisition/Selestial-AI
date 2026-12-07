/**
 * Platform review (P3-106): key health is for admins, as the Owner decided, matching Account economics. Every check
 * calls an outside provider with this backend's keys, so only an admin may start or read one. No provider is called:
 * fetch is a stub that fails the test if reached.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { drainScheduled, NOW, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";

describe("Key health access", () => {
  afterEach(() => vi.unstubAllGlobals());

  // P3-106. Before the repair: any staff role except Growth could list key checks and start one, while Account
  // economics was already admins-only.
  it("lets only admins start or read key checks", async () => {
    const t = start();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    await t.run(async (ctx) => {
      await ctx.db.insert("staff", { userId: "staff-admin", email: "staff-admin@example.com", name: "Admin", role: "admin", status: "active", addedAt: NOW, addedBy: "console" });
      await ctx.db.insert("staff", { userId: "staff-support", email: "staff-support@example.com", name: "Support", role: "support", status: "active", addedAt: NOW, addedBy: "console" });
      await ctx.db.insert("staff", { userId: "staff-reviewer", email: "staff-reviewer@example.com", name: "Reviewer", role: "reviewer", status: "active", addedAt: NOW, addedBy: "console" });
    });
    const admin = t.withIdentity(person("staff-admin"));
    await admin.mutation(api.keyHealth.start, {});
    await drainScheduled(t);
    expect((await admin.query(api.keyHealth.latest, {})).run?.status).toBe("done");

    for (const subject of ["staff-support", "staff-reviewer"]) {
      const other = t.withIdentity(person(subject));
      expect(await refusal(other.mutation(api.keyHealth.start, {}))).toBeTruthy();
      // They learn only that the page is for admins: not the last run, its verdicts or who ran it.
      expect(await other.query(api.keyHealth.latest, {})).toMatchObject({ allowed: false, run: null });
    }
    expect(await t.run((ctx) => ctx.db.query("keyChecks").collect())).toHaveLength(1);
  });
});
